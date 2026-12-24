import { expect, test } from 'vitest';
import { analyzeBehavior, ExplorerCapacityError, explorerConfigSchema } from './behavior-explorer';
import type { ExplorerConfig, ExplorerRow, ExplorerStep } from './behavior-explorer-types';

function row(visit: string, time: number, event: string, props: ExplorerRow['props']): ExplorerRow {
  return { visit, time, event, props, accessType: 'manual', synthetic: false };
}
const rounds: ExplorerConfig = {
  mode: 'objects',
  steps: [{ event: 'game_round_summary', conditions: [] }],
  objectKeys: ['page_id', 'round_id'],
  groupBy: ['mode', 'start_kind', 'product_version'],
  sequence: 'snapshot_seq',
  numerator: 'cleared',
  denominator: 'total',
  duration: 'duration_ms',
  durationUnit: 'ms',
};
const snapshot = (i: number, more: ExplorerRow['props'] = {}) =>
  row('v', i, 'game_round_summary', {
    page_id: 'p',
    round_id: 'hidden-id',
    mode: 'urchin',
    start_kind: 'selected',
    product_version: 'v2',
    snapshot_seq: i,
    cleared: 15,
    total: 490,
    duration_ms: i === 269 ? 8040000 : 25000,
    ...more,
  });
const pageLookup = { event: 'page_summary', key: 'page_id', sequence: 'snapshot_seq' };
const exposure: ExplorerStep = {
  event: '$pageview',
  conditions: [{ field: 'game_available', op: 'eq', value: 'true' }],
};
const funnel: ExplorerConfig = {
  mode: 'funnel',
  lookup: pageLookup,
  groupBy: ['product_version'],
  objectKeys: [],
  steps: [
    exposure,
    {
      event: 'game_round_summary',
      conditions: [{ field: 'cleared', op: 'gt', value: '0' }],
      match: { step: 0, field: 'page_id', previousField: 'page_id' },
    },
    {
      event: 'game_round_summary',
      conditions: [
        { field: 'completed', op: 'eq', value: 'true' },
        { field: 'scope', op: 'eq', value: 'full' },
        { field: 'total', op: 'eq', otherField: 'full_total' },
      ],
      match: { step: 1, field: 'round_id', previousField: 'round_id' },
      allowSame: true,
    },
  ],
};
test('269 reversed cumulative snapshots produce one object and one raw duration', () => {
  const rows = Array.from({ length: 269 }, (_, i) => snapshot(269 - i));
  const result = analyzeBehavior(rounds, rows);
  expect(result.total).toMatchObject({
    count: 1,
    visits: 1,
    durationMean: 8040000,
    distribution: [1, 0, 0, 0, 0, 0],
  });
  expect(result.details[0]).toMatchObject({ numerator: 15, denominator: 490, snapshots: 269 });
  expect(JSON.stringify(result)).not.toContain('hidden-id');
  expect(
    analyzeBehavior(
      {
        ...rounds,
        steps: [
          {
            event: 'game_round_summary',
            conditions: [{ field: 'duration_ms', op: 'lt', value: '30000' }],
          },
        ],
      },
      rows,
    ).total.count,
  ).toBe(0);
});
test('ties, corrections, missing keys, repeats and visits with reused identifiers', () => {
  const r = analyzeBehavior(rounds, [
    snapshot(1),
    snapshot(1, { cleared: 10 }),
    snapshot(2),
    snapshot(2),
    snapshot(3, { round_id: 'b', cleared: 490 }),
    snapshot(4, { round_id: 'c' }),
    snapshot(4, { round_id: 'c', cleared: 22 }),
    snapshot(5, { round_id: '' }),
    snapshot(1, { snapshot_seq: 1.2 }),
    { ...snapshot(2), visit: 'v2' },
  ]);
  expect(r.quality).toMatchObject({ missingKeys: 2, conflicts: 1 });
  expect(r.total).toMatchObject({
    count: 3,
    visits: 2,
    repeatVisits: 1,
    distribution: [2, 0, 0, 0, 1, 0],
  });
});
test('direct exposure and participation need not have a preceding page view', () => {
  const rows: ExplorerRow[] = [];
  for (let i = 0; i < 15; i++) {
    const visit = `v${i}`;
    if (i) rows.push(row(visit, 1, '$pageview', { page_id: 'p' }));
    if (i < 7)
      rows.push({
        ...snapshot(2, {
          completed: i === 1,
          cleared: i === 1 ? 490 : 15,
          scope: 'full',
          full_total: 490,
        }),
        visit,
      });
    rows.push(
      row(visit, 9, 'page_summary', {
        page_id: 'p',
        game_available: true,
        snapshot_seq: 1,
        product_version: 'v2',
      }),
    );
  }
  const direct = analyzeBehavior(
    { ...rounds, steps: [{ ...exposure, event: 'page_summary' }], objectKeys: ['page_id'] },
    rows.filter(r => r.event === 'page_summary'),
  );
  expect(direct.total.visits).toBe(15);
  expect(analyzeBehavior(rounds, rows).total.visits).toBe(7);
  const ordered = analyzeBehavior(funnel, rows.reverse());
  expect(ordered.total.steps).toEqual([14, 6, 1]);
  expect(ordered.groups[0].dimensions).toEqual(['v2']);
});
test('a later entry can convert in its own group, never by borrowing another page or Visit', () => {
  const rows = [
    row('v', 1, '$pageview', { page_id: 'other', game_available: true, product_version: 'v1' }),
    row('v', 2, '$pageview', { page_id: 'p', game_available: true, product_version: 'v2' }),
    snapshot(2),
    { ...snapshot(3), visit: 'elsewhere' },
  ];
  expect(analyzeBehavior(funnel, rows).total.steps).toEqual([1, 0, 0]);
  const result = analyzeBehavior(funnel, [...rows, snapshot(4)]);
  expect(result.total.steps).toEqual([1, 1, 0]);
  expect(result.groups.map(g => g.steps)).toEqual([
    [1, 0, 0],
    [1, 1, 0],
  ]);
});
test('guide target -> article -> qualified read requires both links', () => {
  const config: ExplorerConfig = {
    ...funnel,
    steps: [
      { event: 'click', conditions: [] },
      {
        event: '$pageview',
        conditions: [],
        match: { step: 0, field: 'page_key', previousField: 'target_key' },
      },
      {
        event: 'page_summary',
        conditions: [
          { field: 'active_ms', op: 'gte', value: '15000' },
          { field: 'scrolled', op: 'eq', value: 'true' },
          { field: 'depth_pct', op: 'gte', value: '50' },
        ],
        match: { step: 1, field: 'page_id', previousField: 'page_id' },
      },
    ],
  };
  const rows = [
    row('v', 1, 'click', { target_key: 'a' }),
    row('v', 2, '$pageview', { page_id: 'b' }),
    row('v', 3, 'page_summary', { page_id: 'b', snapshot_seq: 1, page_key: 'a' }),
    row('v', 4, 'page_summary', {
      page_id: 'other',
      snapshot_seq: 1,
      active_ms: 15000,
      depth_pct: 50,
      scrolled: true,
    }),
  ];
  expect(analyzeBehavior(config, rows).total.steps).toEqual([1, 1, 0]);
  rows.push(
    row('v', 5, 'page_summary', { ...rows[3].props, page_id: 'b', page_key: 'a', snapshot_seq: 2 }),
  );
  expect(analyzeBehavior(config, rows).total.steps).toEqual([1, 1, 1]);
});
test('non-blog batch exports: bucket boundaries, invalid denominators and privacy', () => {
  const config: ExplorerConfig = {
    ...rounds,
    steps: [{ event: 'export_progress', conditions: [] }],
    objectKeys: ['job'],
    groupBy: ['format'],
    sequence: 'revision',
    numerator: 'done',
    denominator: 'files',
    duration: 'seconds',
    durationUnit: 's',
  };
  const rows = [0, 1, 2, 3, 4, 5, 0].map((done, i) =>
    row('workspace', i, 'export_progress', {
      job: i,
      revision: 1,
      format: i === 0 ? 'user@example.org' : 'pdf',
      done,
      files: i === 6 ? 0 : 4,
    }),
  );
  const result = analyzeBehavior(config, rows);
  expect(result.total.distribution).toEqual([1, 1, 1, 1, 1, 2]);
  expect(result.total.durationMean).toBeNull();
  expect(result.groups[1].dimensions).toEqual([null]);
  expect(result.groups[0].count).toBe(6);
});
test('no data, missing operands, and display limits', () => {
  expect(analyzeBehavior(funnel, []).total.steps).toEqual([0, 0, 0]);
  const rows = Array.from({ length: 101 }, (_, i) => snapshot(i, { round_id: i, mode: i }));
  const r = analyzeBehavior(rounds, rows);
  expect(r.total.count).toBe(101);
  expect(r.quality.limited).toBe(true);
  expect(r.details).toHaveLength(100);
  expect(r.groups).toHaveLength(100);
  expect(
    analyzeBehavior(
      {
        ...rounds,
        steps: [
          { event: 'game_round_summary', conditions: [{ field: 'missing', op: 'ne', value: '0' }] },
        ],
      },
      rows,
    ).total.count,
  ).toBe(0);
});
test('reject identifiers as dimensions, forward joins, incomplete measures and predicates', () => {
  for (const c of [rounds, funnel]) expect(explorerConfigSchema.safeParse(c).success).toBe(true);
  for (const c of [
    { ...rounds, groupBy: ['user_id'] },
    { ...rounds, numerator: undefined },
    { ...funnel, steps: funnel.steps.slice(1) },
    { ...rounds, steps: [{ event: 'e', conditions: [{ field: 'a', op: 'eq' }] }] },
  ])
    expect(explorerConfigSchema.safeParse(c).success).toBe(false);
});
test('replay requires a new object after the action, not another delivery from the old one', () => {
  const config: ExplorerConfig = {
    mode: 'funnel',
    groupBy: [],
    objectKeys: [],
    steps: [
      { event: 'interaction', conditions: [{ field: 'action', op: 'eq', value: 'replay' }] },
      {
        event: 'game_round_summary',
        firstBy: 'round_id',
        conditions: [],
        match: { step: 0, field: 'page_id', previousField: 'page_id' },
      },
    ],
  };
  const rows = [
    snapshot(1),
    row('v', 2, 'interaction', { action: 'replay', page_id: 'p' }),
    snapshot(3),
  ];
  expect(analyzeBehavior(config, rows).total.steps).toEqual([1, 0]);
  expect(analyzeBehavior(config, [...rows, snapshot(4, { round_id: 'new' })]).total.steps).toEqual([
    1, 1,
  ]);
});

test('pathological join volume fails closed without partial results', () => {
  const rows = Array.from({ length: 1100 }, (_, i) =>
    row('v', i, '$pageview', { page_id: i, game_available: true }),
  );
  expect(() =>
    analyzeBehavior(funnel, [...rows, ...rows.map((_, i) => snapshot(i + 1200))]),
  ).toThrow(ExplorerCapacityError);
});
