import { expect, test } from 'vitest';
import { summarizeTelemetry, TelemetryCapacityError, type TelemetryRow } from './telemetry-summary';

const page = '11111111-1111-4111-8111-111111111111';
const round = '22222222-2222-4222-8222-222222222222';
const opts = { synthetic: false, limit: 500, offset: 0, snapshotAt: 10000 };
const game = (id: string, seq: number, cleared: number, extra = {}) => ({
  eventId: id,
  eventName: 'game_round_summary',
  createdAt: new Date(1000),
  properties: {
    page_id: page,
    round_id: round,
    snapshot_seq: seq,
    mode: 'black-hole',
    scope: 'full',
    total: 10,
    full_total: 10,
    cleared,
    duration_ms: 100,
    completed: cleared === 10,
    reason: 'hidden',
    sound_scheme: 'handpan',
    muted: false,
    synthetic: false,
    start_kind: 'default',
    initial_scheme: 'handpan',
    initial_muted: false,
    scheme_changes: 0,
    mute_changes: 0,
    chord_size: 0,
    guide_opened: false,
    ...extra,
  },
});
test('highest sequence wins over duplicate or late stale snapshots, full clear counted once', () => {
  const result = summarizeTelemetry([game('a', 2, 10), game('b', 1, 2), game('c', 2, 10)], opts);
  expect(result.totals.rounds).toBe(1);
  expect(result.totals.cleared).toBe(10);
  expect(result.totals.completedFullGraphs).toBe(1);
});
test('replay has new round identity and partial views are not full graph clears', () => {
  const result = summarizeTelemetry(
    [
      game('a', 2, 10),
      game('b', 1, 10, { round_id: page }),
      game('c', 1, 10, {
        round_id: '33333333-3333-4333-8333-333333333333',
        scope: 'filtered',
        full_total: 100,
      }),
    ],
    opts,
  );
  expect(result.totals.completedViews).toBe(3);
  expect(result.totals.completedFullGraphs).toBe(2);
  expect(result.totals.pagesWithMultipleFullClears).toBe(1);
});
test('zero-hit exposure, malformed totals, missing test markers and invalid keys are excluded', () => {
  const result = summarizeTelemetry(
    [
      game('a', 1, 0),
      game('b', 1, 11),
      game('c', 1, 1, { synthetic: undefined }),
      game('d', 1, 1, { synthetic: true }),
    ],
    opts,
  );
  expect(result.totals.rounds).toBe(0);
  expect(result.diagnostics.invalidEvents).toBe(4);
});
test('synthetic data segregates from natural data; unregistered properties never escape', () => {
  const run = '44444444-4444-4444-8444-444444444444';
  const rows = [
    game('a', 1, 2, { email: 'secret@example.com' }),
    game('b', 1, 5, { synthetic: true, run_id: run }),
  ];
  expect(summarizeTelemetry(rows, opts).totals.cleared).toBe(2);
  expect(JSON.stringify(summarizeTelemetry(rows, opts))).not.toContain('secret@example.com');
  expect(summarizeTelemetry(rows, { ...opts, synthetic: true, runId: run }).totals.cleared).toBe(5);
});
test('complete totals repeat on pages, stable next offset; configuration snapshots do not add to round totals', () => {
  const rows = [game('a', 1, 3), game('b', 1, 4, { round_id: page })];
  const first = summarizeTelemetry(rows, { ...opts, limit: 1 });
  const second = summarizeTelemetry(rows, { ...opts, limit: 1, offset: 1 });
  expect(first.totals).toEqual(second.totals);
  expect(first.pagination.nextOffset).toBe(1);
  expect(second.pagination.nextOffset).toBeNull();
  expect(first.data[0].eventId).not.toBe(second.data[0].eventId);
  const config = {
    eventId: 'c',
    eventName: 'game_config_summary',
    createdAt: new Date(1000),
    properties: {
      page_id: page,
      round_id: round,
      config_seq: 1,
      snapshot_seq: 1,
      sound_scheme: 'handpan',
      muted: false,
      cleared: 3,
      duration_ms: 10,
      synthetic: false,
    },
  };
  expect(summarizeTelemetry([...rows, config], opts).totals.cleared).toBe(7);
});
test('excess windows fail explicitly, never return plausible partial totals', () => {
  expect(() => summarizeTelemetry(Array(20001).fill(game('a', 1, 1)), opts)).toThrow(
    TelemetryCapacityError,
  );
});
test('page attribution joins by ephemeral page; missing page stays unknown', () => {
  const row: TelemetryRow = {
    eventId: 'p',
    eventName: 'page_summary',
    createdAt: new Date(1000),
    properties: {
      page_id: page,
      snapshot_seq: 1,
      visible_ms: 100,
      active_ms: 90,
      depth_pct: 60,
      synthetic: false,
      entry_domain: 'example.com',
      entry_channel: 'referral',
      page_key: 'zh:home',
      game_available: true,
      scrolled: false,
    },
  };
  const result = summarizeTelemetry([row, game('a', 1, 1)], opts);
  expect(result.data.find(r => r.eventName === 'game_round_summary')?.attribution.entryDomain).toBe(
    'example.com',
  );
  expect(result.totals.gameAvailablePages).toBe(1);
  expect(summarizeTelemetry([game('a', 1, 1)], opts).data[0].attribution.entryChannel).toBe(
    'unknown',
  );
});

test('existing visit grouping spans pages without leaking visit IDs and access types filter independently', () => {
  const rows = [
    { ...game('a', 1, 10, { access_type: 'manual' }), visitId: 'private-visit' },
    {
      ...game('b', 1, 10, { round_id: page, page_id: round, access_type: 'manual' }),
      visitId: 'private-visit',
    },
    {
      ...game('c', 1, 10, {
        round_id: '33333333-3333-4333-8333-333333333333',
        access_type: 'automated',
      }),
      visitId: 'robot-visit',
    },
  ];
  const result = summarizeTelemetry(rows, { ...opts, accessType: 'manual' });
  expect(result.totals.participatingVisits).toBe(1);
  expect(result.totals.replayingVisits).toBe(1);
  expect(result.totals.visitsWithTwoFullClears).toBe(1);
  expect(JSON.stringify(result)).not.toContain('private-visit');
  expect(result.totals.rounds).toBe(2);
});

test('SDK required fields and numeric bounds also apply to imported event rows', () => {
  const complete = game('a', 1, 1);
  for (const field of [
    'start_kind',
    'initial_scheme',
    'initial_muted',
    'scheme_changes',
    'mute_changes',
    'chord_size',
    'guide_opened',
  ]) {
    const properties = { ...complete.properties };
    delete properties[field];
    expect(summarizeTelemetry([{ ...complete, properties }], opts).diagnostics.invalidEvents).toBe(
      1,
    );
  }
  expect(summarizeTelemetry([game('a', 1, 1, { chord_size: 4 })], opts).totals.rounds).toBe(0);
  const p: TelemetryRow = {
    eventId: 'p',
    eventName: 'page_summary',
    createdAt: new Date(1000),
    properties: {
      page_id: page,
      snapshot_seq: 1,
      visible_ms: 100,
      active_ms: 90,
      depth_pct: 60,
      synthetic: false,
      page_key: 'zh:home',
      game_available: true,
      scrolled: false,
    },
  };
  for (const field of ['page_key', 'game_available', 'scrolled']) {
    const properties = { ...p.properties };
    delete properties[field];
    expect(summarizeTelemetry([{ ...p, properties }], opts).diagnostics.invalidEvents).toBe(1);
  }
  expect(
    summarizeTelemetry([{ ...p, properties: { ...p.properties, depth_pct: 10.5 } }], opts).totals
      .pages,
  ).toBe(0);
});

test('different synthetic runs can reuse page and visit fixtures without mixing attribution or rounds', () => {
  const r1 = '44444444-4444-4444-8444-444444444444',
    r2 = '55555555-5555-4555-8555-555555555555';
  const pageRow = (id: string, run: string, domain: string): TelemetryRow => ({
    eventId: id,
    eventName: 'page_summary',
    createdAt: new Date(1000),
    visitId: 'same-fixture',
    properties: {
      page_id: page,
      snapshot_seq: 1,
      visible_ms: 100,
      active_ms: 50,
      depth_pct: 0,
      page_key: 'zh:home',
      game_available: true,
      scrolled: false,
      synthetic: true,
      run_id: run,
      entry_domain: domain,
    },
  });
  const rows = [
    pageRow('pa', r1, 'first.example'),
    pageRow('pb', r2, 'second.example'),
    { ...game('ga', 1, 10, { synthetic: true, run_id: r1 }), visitId: 'same-fixture' },
    { ...game('gb', 1, 10, { synthetic: true, run_id: r2 }), visitId: 'same-fixture' },
  ];
  const result = summarizeTelemetry(rows, { ...opts, synthetic: true });
  expect(result.totals.participatingVisits).toBe(2);
  expect(result.totals.replayingVisits).toBe(0);
  expect(result.totals.participatingPages).toBe(2);
  expect(result.data.find(r => r.eventId === 'ga')?.attribution.entryDomain).toBe('first.example');
  expect(result.data.find(r => r.eventId === 'gb')?.attribution.entryDomain).toBe('second.example');
  expect(result.data.find(r => r.eventId === 'ga')?.roundCounts?.rounds).toBe(1);
});
