import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { summarizeTelemetry, type TelemetryRow } from './telemetry-summary';

const opts = { synthetic: false, limit: 10, offset: 0, snapshotAt: 100000 };
const a = randomUUID(),
  b = randomUUID(),
  c = randomUUID(),
  d = randomUUID(),
  round = randomUUID();
const row = (at: number, page: string, eventName: string, extra = {}): TelemetryRow => ({
  createdAt: new Date(at),
  eventId: randomUUID(),
  eventName,
  visitId: 'private-visit',
  properties: { page_id: page, synthetic: false, access_type: 'manual', ...extra },
});
const pv = (at: number, id: string) => row(at, id, 'pageview');
const page = (at: number, id: string, key: string, extra = {}) =>
  row(at, id, 'page_summary', {
    page_key: key,
    game_available: false,
    scrolled: false,
    visible_ms: 18000,
    active_ms: 15000,
    depth_pct: 50,
    snapshot_seq: 1,
    ...extra,
  });
const action = (at: number, id: string, name: string, target?: string, extra = {}) =>
  row(at, id, 'blog_interaction', {
    action: name,
    action_id: randomUUID(),
    target_key: target,
    ...extra,
  });
const signal = (at: number, feature: string) =>
  row(at, a, 'blog_diagnostic', { action_id: randomUUID(), kind: 'dead_click', feature });
const game = (at: number, seq: number, complete: boolean) =>
  row(at, a, 'game_round_summary', {
    round_id: round,
    mode: 'black-hole',
    start_kind: 'default',
    scope: 'full',
    total: 10,
    full_total: 10,
    cleared: complete ? 10 : 1,
    duration_ms: 500,
    completed: complete,
    reason: complete ? 'complete' : 'start',
    sound_scheme: 'handpan',
    muted: false,
    initial_scheme: 'handpan',
    initial_muted: false,
    scheme_changes: 0,
    mute_changes: 0,
    chord_size: 0,
    guide_opened: false,
    snapshot_seq: seq,
  });
function counts(rows: TelemetryRow[], name: string) {
  return summarizeTelemetry(rows, opts)
    .behavior.funnels.find(f => f.name === name)
    ?.steps.map(s => s.visits);
}
test('explicit PV survives access filtering without a summary and keeps the landing UTM', () => {
  const first = { ...pv(1, a), utmSource: 'github', utmMedium: 'readme' };
  const manual = { ...opts, accessType: 'manual' as const };
  expect(summarizeTelemetry([first], manual)).toMatchObject({
    data: [],
    totals: { pages: 0 },
    behavior: { visits: 1, tiers: { brief: 1 } },
  });
  const rows = [
    first,
    pv(2, b),
    page(3, b, 'zh:notes:one', { entry_channel: 'internal', entry_domain: 'example.org' }),
  ];
  const result = summarizeTelemetry(rows, manual);
  expect(result.behavior).toEqual(summarizeTelemetry(rows, opts).behavior);
  expect(result.behavior).toMatchObject({
    tiers: { exploring: 1 },
    sources: [{ source: 'github', medium: 'readme', channel: 'unknown', domain: 'unknown' }],
  });
});
test.each(['automated', 'unknown'] as const)(
  'same-page events cannot reclassify a PV marked %s',
  accessType => {
    const first = { ...row(1, a, 'pageview', { access_type: accessType }), utmSource: 'github' };
    const rows = [first, page(2, a, 'zh:home')];
    const manual = summarizeTelemetry(rows, { ...opts, accessType: 'manual' });
    expect(manual.totals.pages).toBe(1);
    expect(manual.behavior.sources[0].source).toBe('unknown');
    expect(manual.behavior.funnels.find(f => f.name === 'home')?.steps[0].visits).toBe(0);
    expect(summarizeTelemetry(rows, { ...opts, accessType }).behavior).toMatchObject({
      tiers: { brief: 1 },
      sources: [{ source: 'github' }],
    });
  },
);
test('legacy PV requires matching access evidence on that page, visit and run', () => {
  const first = { ...row(1, a, 'pageview', { access_type: undefined }), utmSource: 'github' };
  const summary = page(2, a, 'zh:home');
  const manual = { ...opts, accessType: 'manual' as const };
  expect(summarizeTelemetry([first, summary], manual).behavior.sources[0].source).toBe('github');
  expect(summarizeTelemetry([first], { ...opts, accessType: 'unknown' }).behavior.visits).toBe(0);
  for (const other of [page(2, b, 'zh:home'), { ...summary, visitId: 'other' }]) {
    expect(summarizeTelemetry([first, other], manual).behavior.sources).toMatchObject([
      { source: 'unknown' },
    ]);
  }
  const runs = [first, summary].map(r => ({
    ...r,
    properties: { ...r.properties, synthetic: true, run_id: randomUUID() },
  }));
  expect(summarizeTelemetry(runs, { ...manual, synthetic: true }).behavior.visits).toBe(1);
});
test('same-ms search uses sequence despite reversed event IDs and duplicate attempts', () => {
  const search = { ...action(5, a, 'search', undefined, { action_seq: 1 }), eventId: 'z' };
  const click = {
    ...action(5, a, 'search_click', 'zh:notes:one', { action_seq: 2 }),
    eventId: 'a',
  };
  const laterSearch = action(5, a, 'search', undefined, { action_seq: 1000000 });
  const read = page(7, b, 'zh:notes:one', { scrolled: true });
  const attempts = [
    click,
    laterSearch,
    search,
    { ...click, eventId: 'b' },
    { ...search, eventId: 'y' },
  ];
  const rows = [...attempts, pv(6, b), read];
  expect(counts(rows, 'search')).toEqual([1, 1, 1, 1]);
  expect(counts([...rows].reverse(), 'search')).toEqual([1, 1, 1, 1]);
  const report = summarizeTelemetry(rows, opts);
  expect(report.totals.interactions).toBe(3);
  expect(report.data.map(r => r.properties.action_seq)).toEqual(
    expect.arrayContaining([1, 2, 1000000]),
  );
  expect(counts([...attempts, pv(5, b), read], 'search')).toEqual([1, 1, 0, 0]);
  expect(counts([click, { ...click, createdAt: new Date(8) }, laterSearch], 'search')).toEqual([
    1, 0, 0, 0,
  ]);
});
test('ties without strictly increasing valid sequence within a page, visit and run stay unordered', () => {
  const search = action(5, a, 'search', undefined, { action_seq: 2 });
  const click = action(5, a, 'search_click', 'zh:notes:one', { action_seq: 3 });
  expect(counts([search, { ...click, createdAt: new Date(4) }], 'search')).toEqual([1, 0, 0, 0]);
  for (const action_seq of [undefined, 0, -1, 1.5, '1', 3, 4, 1000001]) {
    const invalid = action(5, a, 'search', undefined, { action_seq });
    expect(counts([invalid, click], 'search')).toEqual([1, 0, 0, 0]);
  }
  for (const other of [
    action(5, a, 'search_click', 'zh:notes:one'),
    action(5, a, 'search_click', 'zh:notes:one', { action_seq: 1000001 }),
    action(5, b, 'search_click', 'zh:notes:one', { action_seq: 3 }),
    { ...click, visitId: 'other' },
  ]) {
    expect(counts([search, other], 'search')).toEqual([1, 0, 0, 0]);
  }
  const runs = [search, click].map(r => ({
    ...r,
    properties: { ...r.properties, synthetic: true, run_id: randomUUID() },
  }));
  const report = summarizeTelemetry(runs, { ...opts, synthetic: true });
  expect(report.behavior.funnels.find(f => f.name === 'search')?.steps[1].visits).toBe(0);
  expect(
    counts([action(5, a, 'search_empty', undefined, { action_seq: 1 }), click], 'search'),
  ).toEqual([0, 0, 0, 0]);
});
test('PV time determines landing, ordered retry succeeds, article, author and continuation stay linked', () => {
  const rows = [
    { ...pv(1, a), utmSource: 'chatgpt', utmMedium: 'ai' },
    action(2, a, 'featured', 'zh:notes:miss'),
    action(3, a, 'atlas_preview', 'zh:notes:one'),
    pv(4, b),
    page(5, b, 'zh:notes:one', { scrolled: true }),
    pv(6, c),
    page(8, c, 'zh:notes:two', { previous_key: 'zh:notes:one' }),
    action(9, c, 'profile', 'zh:profile'),
    pv(10, d),
    action(11, d, 'project'),
    page(12, d, 'zh:profile'),
    page(13, a, 'zh:home', { entry_domain: 'example.org', entry_channel: 'ai' }),
  ].reverse();
  const result = summarizeTelemetry(rows, opts);
  expect(counts(rows, 'home')).toEqual([1, 1, 1, 1]);
  expect(counts(rows, 'author')).toEqual([1, 1, 1]);
  expect(counts(rows, 'continueReading')).toEqual([1, 1, 1]);
  expect(result.behavior.tiers.highIntent).toBe(1);
  expect(result.behavior.sources).toMatchObject([
    {
      domain: 'example.org',
      channel: 'ai',
      source: 'chatgpt',
      medium: 'ai',
      readVisits: 1,
      engagedVisits: 1,
      contactVisits: 0,
    },
  ]);
  expect(JSON.stringify(result)).not.toContain('private-visit');
  expect(summarizeTelemetry(rows, { ...opts, limit: 1, offset: 1 }).behavior).toEqual(
    result.behavior,
  );
});
test('search retries require same origin page, strict order and matching target. Signals never count as actions', () => {
  const repeated = signal(7, 'search');
  const rows = [
    { ...pv(1, a), utmSource: 'sensitive-text', utmMedium: 'personal' },
    action(2, a, 'search_click', 'zh:notes:one'),
    action(3, a, 'search'),
    action(3, a, 'search_click', 'zh:notes:one'),
    action(4, b, 'search_click', 'zh:notes:one'),
    action(5, a, 'search_click', 'zh:notes:miss'),
    pv(6, b),
    repeated,
    repeated,
    signal(8, 'navigation'),
    page(9, b, 'zh:notes:one', { scrolled: true }),
    page(10, a, 'zh:search'),
  ];
  const result = summarizeTelemetry(rows, opts);
  expect(counts(rows, 'search')).toEqual([1, 1, 0, 0]);
  expect(result.behavior.funnels.find(f => f.name === 'search')?.steps[2]).toMatchObject({
    lost: 1,
    lostWithSignal: 1,
  });
  expect(result.totals).toMatchObject({ diagnostics: 2, interactions: 5 });
  expect(result.behavior.signals).toHaveLength(2);
  expect(result.behavior.signals[0].events).toBe(1);
  expect(JSON.stringify(result)).not.toContain('sensitive-text');
  expect(result.behavior.sources[0].medium).toBe('unknown');
  expect(
    counts(
      [
        ...rows,
        action(11, a, 'search_click', 'zh:notes:one'),
        pv(12, c),
        page(13, c, 'zh:notes:one'),
        action(14, c, 'copy'),
      ],
      'search',
    ),
  ).toEqual([1, 1, 1, 1]);
  expect(
    counts(
      [
        ...rows,
        action(11, a, 'search_click', 'zh:notes:one'),
        { ...pv(12, c), visitId: 'separate' },
        page(13, c, 'zh:notes:one'),
      ],
      'search',
    ),
  ).toEqual([1, 1, 0, 0]);
});
test('guide requires the same round and target, but not a clear. Later snapshots do not erase first hit', () => {
  const rows = [
    pv(1, a),
    game(2, 1, false),
    action(3, a, 'game_guide', 'zh:notes:one', { round_id: b }),
    pv(5, b),
    page(6, b, 'zh:notes:one', { scrolled: true }),
    page(7, a, 'zh:home', { game_available: true }),
  ];
  expect(counts(rows, 'gameGuide')).toEqual([1, 0, 0, 0]);
  rows.push(action(4, a, 'game_guide', 'zh:notes:one', { round_id: round }));
  expect(counts(rows, 'gameGuide')).toEqual([1, 1, 1, 1]);
  expect(counts(rows, 'game')).toEqual([1, 1, 0]);
  rows.push(game(8, 2, true));
  expect(counts(rows, 'gameGuide')).toEqual([1, 1, 1, 1]);
  expect(counts(rows, 'game')).toEqual([1, 1, 1]);
});
test('rapid traversal retains visits, excludes explicit input and respects distinct keys, access and rolling 60s', () => {
  const rows: TelemetryRow[] = [];
  for (let i = 0; i < 10; i++) {
    const id = randomUUID();
    rows.push(pv(1000 + i * 6000, id), page(1500 + i * 6000, id, `zh:notes:${i}`));
  }
  const behavior = summarizeTelemetry(rows, opts).behavior;
  expect(behavior).toMatchObject({
    visits: 1,
    suspiciousVisits: 1,
    tiers: { exploring: 1 },
    sources: [{ suspiciousVisits: 1 }],
  });
  expect(summarizeTelemetry(rows, { ...opts, accessType: 'automated' }).behavior.visits).toBe(0);
  expect(
    summarizeTelemetry([...rows, action(50, a, 'search')], opts).behavior.suspiciousVisits,
  ).toBe(0);
  rows[0].createdAt = new Date(-10000);
  expect(summarizeTelemetry(rows, opts).behavior.suspiciousVisits).toBe(0);
  rows[0].createdAt = new Date(1000);
  rows[1].properties.page_key = 'zh:notes:1';
  expect(summarizeTelemetry(rows, opts).behavior.suspiciousVisits).toBe(0);
});
