// Isolated fixtures only. No production URL, credentials or environment overrides accepted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import bcrypt from 'bcryptjs';

const base = 'http://127.0.0.1:3035';
const container = 'forami-local-database-1';
assert.equal(
  execFileSync('docker', ['port', container, '5432'], { encoding: 'utf8' }).trim(),
  '127.0.0.1:55435',
);
const sql = statement =>
  execFileSync(
    'docker',
    [
      'exec',
      '-i',
      container,
      'psql',
      '-U',
      'forami',
      '-d',
      'forami',
      '-v',
      'ON_ERROR_STOP=1',
      '-At',
    ],
    { input: statement, encoding: 'utf8' },
  );
assert.equal(sql('SELECT current_database();').trim(), 'forami');
const q = value => `'${String(value).replaceAll("'", "''")}'`;
const [owner, other, website, foreign, session, page, runId, round1, round2, round3] = Array.from(
  { length: 10 },
  randomUUID,
);
const username = `telemetry-${owner.slice(0, 8)}`;
const password = randomUUID();
const start = Date.now() - 3600000;
const end = start + 120000;
const range = `startAt=${start}&endAt=${end}`;
const own = `/api/websites/${website}`;
const directory = `test-results/blog-telemetry-${runId}`;
mkdirSync(directory, { recursive: true });
const checks = [];
let cleaned = false;
let success = false;
const check = (condition, label) => {
  assert(condition, label);
  checks.push(label);
};
async function request(path, token, status = 200, method = 'GET', body, headers = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  assert.equal(response.status, status, `${method} ${path.split('?')[0]} status`);
  checks.push(`${method} ${path.split('?')[0]} ${status}`);
  return response.json();
}
function event(name, properties, at, type = 2) {
  const id = randomUUID();
  let statement = `INSERT INTO website_event(event_id,website_id,session_id,visit_id,url_path,hostname,event_type,event_name,created_at) VALUES (${q(id)},${q(website)},${q(session)},${q(session)},'/guide','example.com',${type},${name ? q(name) : 'NULL'},${q(new Date(at).toISOString())});`;
  for (const [key, value] of Object.entries(properties)) {
    const number = typeof value === 'number';
    const dataType = number ? 2 : typeof value === 'boolean' ? 3 : 1;
    statement += `INSERT INTO event_data(event_data_id,website_id,website_event_id,data_key,string_value,number_value,data_type,created_at) VALUES (${q(randomUUID())},${q(website)},${q(id)},${q(key)},${number ? 'NULL' : q(value)},${number ? value : 'NULL'},${dataType},${q(new Date(at).toISOString())});`;
  }
  sql(`BEGIN;${statement}COMMIT;`);
}
const common = { page_id: page, synthetic: true, run_id: runId, access_type: 'automated' };
const pageProps = {
  ...common,
  snapshot_seq: 1,
  visible_ms: 1000,
  active_ms: 500,
  depth_pct: 20,
  entry_domain: 'example.org',
  entry_channel: 'referral',
  page_key: 'guide',
  game_available: true,
  scrolled: false,
};
const roundProps = {
  ...common,
  round_id: round1,
  snapshot_seq: 1,
  mode: 'black-hole',
  scope: 'full',
  total: 10,
  full_total: 10,
  cleared: 2,
  duration_ms: 500,
  completed: false,
  reason: 'hidden',
  start_kind: 'default',
  initial_scheme: 'felt-piano',
  initial_muted: false,
  scheme_changes: 0,
  mute_changes: 0,
  chord_size: 0,
  guide_opened: false,
  sound_scheme: 'felt-piano',
  muted: false,
};
const configProps = {
  ...common,
  round_id: round1,
  config_seq: 1,
  snapshot_seq: 1,
  sound_scheme: 'felt-piano',
  muted: false,
  cleared: 2,
  duration_ms: 500,
};
try {
  sql(`BEGIN;
    INSERT INTO "user"(user_id,username,password,role) VALUES (${q(owner)},${q(username)},${q(bcrypt.hashSync(password, 10))},'user'),(${q(other)},${q(`${username}-other`)},${q(bcrypt.hashSync(randomUUID(), 10))},'user');
    INSERT INTO website(website_id,name,domain,user_id,created_by) VALUES (${q(website)},'Local telemetry fixture','example.com',${q(owner)},${q(owner)}),(${q(foreign)},'Local foreign fixture','example.org',${q(other)},${q(other)});
    INSERT INTO session(session_id,website_id,browser,os,device) VALUES (${q(session)},${q(website)},'chrome','Windows 10','desktop'); COMMIT;`);
  const { token } = await request('/api/auth/login', null, 200, 'POST', { username, password });
  const key = await request('/api/me/api-keys', token, 200, 'POST', {
    name: 'local-blog-telemetry',
  });
  event(null, common, start + 1000, 1);
  const diagnostic = {
    ...common,
    action_id: randomUUID(),
    kind: 'dead_click',
    feature: 'navigation',
  };
  event('blog_diagnostic', diagnostic, start + 11000);
  event('blog_diagnostic', diagnostic, start + 12000);
  event('page_summary', pageProps, start + 20000);
  event('game_round_summary', roundProps, start + 21000);
  event('game_config_summary', configProps, start + 22000);
  let stats = await request(`${own}/stats?${range}`, key.key);
  check(
    stats.bounces === 1 && stats.pageviews === 1,
    'one PV, diagnostics and three snapshots preserve bounce',
  );
  let detail = await request(`${own}/sessions/${session}`, key.key);
  check(Number(detail.totaltime) === 0, 'snapshot timestamps do not extend session duration');
  stats = await request(`${own}/stats?${range}&excludeBounce=true`, key.key);
  check(stats.pageviews === 0, 'excludeBounce removes passive-only visit');
  event(
    'blog_interaction',
    { ...common, action_id: randomUUID(), action: 'atlas_read' },
    start + 5000,
  );
  stats = await request(`${own}/stats?${range}`, key.key);
  check(stats.bounces === 0, 'real interaction prevents bounce');
  detail = await request(`${own}/sessions/${session}`, key.key);
  check(Number(detail.totaltime) === 4, 'duration reflects real interaction only');
  event(
    'page_summary',
    { ...pageProps, snapshot_seq: 2, visible_ms: 4000, active_ms: 2500, depth_pct: 90 },
    start + 30000,
  );
  event('page_summary', { ...pageProps, snapshot_seq: 1 }, start + 31000);
  event(
    'game_round_summary',
    {
      ...roundProps,
      snapshot_seq: 2,
      cleared: 10,
      completed: true,
      duration_ms: 3000,
      reason: 'complete',
    },
    start + 40000,
  );
  event(
    'game_round_summary',
    {
      ...roundProps,
      snapshot_seq: 2,
      cleared: 10,
      completed: true,
      duration_ms: 3000,
      reason: 'complete',
    },
    start + 41000,
  );
  event(
    'game_round_summary',
    {
      ...roundProps,
      round_id: round2,
      cleared: 10,
      completed: true,
      duration_ms: 2000,
      reason: 'complete',
      mode: 'urchin',
    },
    start + 42000,
  );
  event(
    'game_round_summary',
    {
      ...roundProps,
      round_id: round3,
      scope: 'recent',
      total: 4,
      cleared: 4,
      completed: true,
      duration_ms: 1000,
      reason: 'complete',
    },
    start + 43000,
  );
  event(
    'game_config_summary',
    { ...configProps, snapshot_seq: 2, cleared: 10, duration_ms: 3000 },
    start + 44000,
  );
  event(
    'game_config_summary',
    {
      ...configProps,
      config_seq: 2,
      sound_scheme: 'handpan',
      muted: true,
      cleared: 0,
      duration_ms: 0,
    },
    start + 45000,
  );
  const natural = { ...pageProps, page_id: randomUUID(), synthetic: false, access_type: 'manual' };
  delete natural.run_id;
  event('page_summary', natural, start + 46000);
  const query = `${own}/telemetry?${range}&synthetic=true&runId=${runId}`;
  const result = await request(query, key.key);
  check(
    result.totals.rounds === 3 &&
      result.totals.completedViews === 3 &&
      result.totals.completedFullGraphs === 2,
    'three rounds, two full-graph clears; duplicate snapshots do not add rounds',
  );
  check(
    result.totals.pagesWithMultipleFullClears === 1 && result.totals.visitsWithTwoFullClears === 1,
    'replays remain distinct within page and visit',
  );
  check(
    result.totals.configurations === 2 &&
      result.totals.cleared === 24 &&
      result.totals.durationMs === 6000,
    'configuration dedup and cumulative round totals',
  );
  check(
    result.totals.visibleMs === 4000 && result.totals.activeMs === 2500,
    'higher sequence wins even when lower sequence arrives later',
  );
  check(
    result.data.every(row => row.attribution.entryDomain === 'example.org'),
    'page attribution reaches round/config/interaction rows',
  );
  check(
    result.totals.diagnostics === 1 &&
      result.totals.interactions === 1 &&
      result.behavior.signals[0].events === 1,
    'diagnostic retries count once outside interactions',
  );
  check(
    result.behavior.funnels.find(f => f.name === 'game').steps[2].visits === 1,
    'game exposure, first hit and full graph in same visit',
  );
  const defaultResult = await request(`${own}/telemetry?${range}`, key.key);
  check(
    defaultResult.totals.pages === 1 && defaultResult.totals.rounds === 0,
    'synthetic excluded by default',
  );
  check(
    (await request(`${own}/telemetry?${range}&accessType=automated`, key.key)).totals.pages === 0,
    'accessType filter is separate from synthetic marker',
  );
  const first = await request(`${query}&limit=2`, key.key);
  const ids = first.data.map(row => row.eventId);
  let offset = first.pagination.nextOffset;
  while (offset !== null) {
    const next = await request(
      `${query}&limit=2&offset=${offset}&snapshotAt=${first.pagination.snapshotAt}`,
      key.key,
    );
    check(
      JSON.stringify(next.totals) === JSON.stringify(first.totals),
      'pagination totals refer to full window',
    );
    ids.push(...next.data.map(row => row.eventId));
    offset = next.pagination.nextOffset;
  }
  check(
    new Set(ids).size === result.pagination.totalGroups &&
      ids.length === result.pagination.totalGroups,
    'pagination has no omitted or repeated groups',
  );
  const early = await request(
    `${own}/telemetry?startAt=${start}&endAt=${start + 35000}&synthetic=true&runId=${runId}`,
    key.key,
  );
  check(
    early.totals.rounds === 1 && early.totals.completedFullGraphs === 0,
    'window does not invent later completion',
  );
  const late = await request(
    `${own}/telemetry?startAt=${start + 35000}&endAt=${end}&synthetic=true&runId=${runId}`,
    key.key,
  );
  check(
    late.totals.rounds === 3 && late.data.every(row => row.attribution.entryDomain === 'unknown'),
    'later window explicitly lacks earlier page attribution',
  );
  await request(query, null, 401);
  await request(`/api/websites/${foreign}/telemetry?${range}`, key.key, 403);
  await request(query, key.key, 401, 'GET', undefined, { 'x-formami-access-key': 'invalid' });
  await request(`${own}/telemetry?${range}&runId=${runId}`, key.key, 400);
  const share = await request(`${own}/shares`, token, 200, 'POST', { name: 'Local fixture only' });
  const shareAuth = await request(`/api/share/${share.slug}`, null);
  await request(query, null, 401, 'GET', undefined, { 'x-formami-share-token': shareAuth.token });
  const sendRun = randomUUID();
  await request(
    '/api/send',
    null,
    200,
    'POST',
    {
      type: 'event',
      payload: {
        website,
        hostname: 'example.com',
        url: '/guide',
        name: 'page_summary',
        data: { ...pageProps, page_id: randomUUID(), run_id: sendRun },
      },
    },
    { 'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36' },
  );
  const sent = await request(
    `${own}/telemetry?startAt=${Date.now() - 120000}&endAt=${Date.now() + 60000}&synthetic=true&runId=${sendRun}`,
    key.key,
  );
  check(
    sent.totals.pages === 1,
    'real /api/send data types survive storage and telemetry aggregation',
  );
  // Exercise the public collector, real event_data types, UTM columns and visit grouping.
  const trace = randomUUID();
  const home = randomUUID(),
    landing = randomUUID(),
    note = randomUUID(),
    guideRound = randomUUID();
  const capture = Math.floor(Date.now() / 1000) - 60;
  const homeKey = 'zh:home',
    noteKey = 'zh:notes:example';
  async function collect(offset, pageId, name, props = {}) {
    const data = { ...props, page_id: pageId, synthetic: true, run_id: trace };
    if (name) data.access_type = 'manual';
    await request(
      '/api/send',
      null,
      200,
      'POST',
      {
        type: 'event',
        payload: {
          website,
          hostname: 'example.com',
          url:
            pageId === home || pageId === landing
              ? '/?utm_source=chatgpt&utm_medium=ai'
              : '/notes/example/',
          timestamp: capture + Math.floor(offset / 1000),
          timestampOffsetMs: offset % 1000,
          name,
          data,
        },
      },
      { 'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36' },
    );
  }
  const click = (action, target_key) => ({ action, action_id: randomUUID(), target_key });
  await collect(5, home);
  await collect(30, home, 'blog_interaction', click('search'));
  await collect(41, home, 'blog_diagnostic', {
    action_id: randomUUID(),
    kind: 'dead_click',
    feature: 'search',
  });
  await collect(45, home, 'blog_diagnostic', {
    action_id: randomUUID(),
    kind: 'feature_error',
    feature: 'search',
  });
  await collect(65, home, 'game_round_summary', {
    ...roundProps,
    round_id: guideRound,
    reason: 'start',
  });
  await collect(83, home, 'blog_interaction', {
    ...click('game_guide', noteKey),
    round_id: guideRound,
  });
  await collect(85, home, 'blog_interaction', click('atlas_preview', noteKey));
  await collect(110, home, 'game_round_summary', {
    ...roundProps,
    round_id: guideRound,
    reason: 'complete',
    snapshot_seq: 2,
    completed: true,
    cleared: 10,
  });
  await collect(120, note);
  await collect(130, home, 'page_summary', {
    ...pageProps,
    page_key: homeKey,
    entry_channel: 'ai',
    entry_domain: 'example.org',
  });
  await collect(17000, note, 'page_summary', {
    ...pageProps,
    page_key: noteKey,
    previous_key: homeKey,
    entry_channel: 'internal',
    is_article: true,
    scrolled: true,
    active_ms: 15000,
    visible_ms: 16500,
    depth_pct: 65,
    game_available: false,
  });
  const tracePath = `${own}/telemetry?startAt=${capture * 1000}&endAt=${capture * 1000 + 18000}&synthetic=true&accessType=manual&runId=${trace}`;
  const fixture = await request(tracePath, key.key);
  const { behavior } = fixture;
  const steps = name => behavior.funnels.find(f => f.name === name).steps;
  check(
    behavior.visits === 1 &&
      behavior.tiers.engaged === 1 &&
      behavior.sources[0].channel === 'ai' &&
      behavior.sources[0].source === 'chatgpt' &&
      behavior.sources[0].medium === 'ai' &&
      behavior.sources[0].readVisits === 1,
    'collector landing by PV, controlled UTM and effective reading',
  );
  check(
    ['home', 'game', 'gameGuide'].every(name => steps(name).every(step => step.visits === 1)),
    'millisecond order and same-round guide before clear survive storage',
  );
  check(
    steps('search')[1].lost === 1 &&
      steps('search')[1].lostWithSignal === 1 &&
      fixture.totals.diagnostics === 2,
    'two related problem signals count one lost visit',
  );
  check(
    !/visit_id|visitId|sessionId|session_id|token/i.test(JSON.stringify(fixture)),
    'no visit, session or token in aggregate response',
  );
  const filtered = await request(
    tracePath.replace('accessType=manual', 'accessType=automated'),
    key.key,
  );
  check(
    filtered.behavior.visits === 0 && filtered.data.length === 0,
    'access filter removes mismatched PV and events',
  );
  writeFileSync('test-results/p0p1-telemetry.json', JSON.stringify(fixture, null, 2));
  const searchPage = randomUUID();
  const article = randomUUID();
  const manual = { access_type: 'manual' };
  const windowPath = end =>
    `${own}/telemetry?startAt=${capture * 1000 + 20000}&endAt=${capture * 1000 + end}&synthetic=true&accessType=manual&runId=${trace}`;
  await collect(20000, landing, undefined, manual);
  await collect(21000, searchPage, undefined, manual);
  await collect(21001, searchPage, 'page_summary', {
    ...pageProps,
    page_key: 'zh:search',
    entry_channel: 'internal',
  });
  const single = await request(windowPath(21000), key.key);
  check(
    single.data.length === 0 && single.behavior.tiers.brief === 1,
    'explicit PV alone counts as brief',
  );
  const multi = await request(windowPath(22000), key.key);
  const [source] = multi.behavior.sources;
  check(
    multi.behavior.tiers.exploring === 1 &&
      source.channel === 'unknown' &&
      source.domain === 'unknown' &&
      source.source === 'chatgpt' &&
      source.medium === 'ai',
    'missing landing summary preserves first PV UTM without borrowing later attribution',
  );
  const resultClick = { ...click('search_click', noteKey), action_seq: 2 };
  await collect(22000, searchPage, 'blog_interaction', resultClick);
  await collect(22000, searchPage, 'blog_interaction', { ...click('search'), action_seq: 1 });
  await collect(22000, searchPage, 'blog_interaction', resultClick);
  await collect(22001, article, undefined, manual);
  await collect(38000, article, 'page_summary', {
    ...pageProps,
    page_key: noteKey,
    is_article: true,
    scrolled: true,
    active_ms: 15000,
    visible_ms: 15500,
    depth_pct: 65,
  });
  const ordered = await request(windowPath(39000), key.key);
  check(
    ordered.totals.interactions === 2 &&
      ordered.data.some(r => r.properties.action_seq === 2) &&
      ordered.behavior.funnels
        .find(f => f.name === 'search')
        .steps.every(step => step.visits === 1),
    'same-ms search sequence survives collection, reversed delivery, retry and query',
  );
  await request(`/api/me/api-keys/${key.id}`, token, 200, 'DELETE');
  await request(query, key.key, 401);
  success = true;
} finally {
  sql(
    `BEGIN; DELETE FROM share WHERE entity_id=${q(website)}; DELETE FROM api_key WHERE user_id=${q(owner)}; DELETE FROM event_data WHERE website_id=${q(website)}; DELETE FROM website_event WHERE website_id=${q(website)}; DELETE FROM session WHERE website_id=${q(website)}; DELETE FROM website WHERE website_id IN (${q(website)},${q(foreign)}); DELETE FROM "user" WHERE user_id IN (${q(owner)},${q(other)}); COMMIT;`,
  );
  cleaned =
    sql(`SELECT count(*) FROM "user" WHERE user_id IN (${q(owner)},${q(other)});`).trim() === '0';
  writeFileSync(
    `${directory}/verification.json`,
    JSON.stringify(
      {
        success,
        cleaned,
        productionUsed: false,
        base,
        runId,
        checks,
        completedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}
console.log(
  `PASS ${checks.length} local checks; fixtures cleaned=${cleaned}; evidence=${directory}/verification.json`,
);
