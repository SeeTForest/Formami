// Isolated fixtures only. No production URL, credentials or environment overrides accepted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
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

import { chromium } from '@playwright/test';

const [owner, other, website, foreign, session, page, round1, round2] = Array.from(
  { length: 8 },
  () => randomUUID(),
);
const username = `explorer-${owner.slice(0, 8)}`;
const password = randomUUID();
const directory = `test-results/behavior-${owner}`;
mkdirSync(directory, { recursive: true });
const checks = [];
const start = Date.now() - 60000;
const path = `/api/websites/${website}/behavior-explorer`;
let browser;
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
try {
  sql(`BEGIN;
    INSERT INTO "user"(user_id,username,password,role) VALUES (${q(owner)},${q(username)},${q(bcrypt.hashSync(password, 10))},'user'),(${q(other)},${q(`${username}-other`)},${q(bcrypt.hashSync(randomUUID(), 10))},'user');
    INSERT INTO website(website_id,name,domain,user_id,created_by) VALUES (${q(website)},'Local telemetry fixture','example.com',${q(owner)},${q(owner)}),(${q(foreign)},'Local foreign fixture','example.org',${q(other)},${q(other)});
    INSERT INTO session(session_id,website_id,browser,os,device) VALUES (${q(session)},${q(website)},'chrome','Windows 10','desktop'); COMMIT;`);
  const { token } = await request('/api/auth/login', null, 200, 'POST', { username, password });
  const common = { synthetic: false, access_type: 'manual', page_id: page };
  const progress = {
    ...common,
    round_id: round1,
    snapshot_seq: 2,
    cleared: 15,
    total: 490,
    scope: 'full',
    full_total: 490,
    completed: false,
    duration_ms: 8040000,
    mode: 'urchin',
  };
  event(null, common, start, 1);
  event('game_round_summary', progress, start + 1000);
  event('game_round_summary', { ...progress, snapshot_seq: 1, cleared: 1 }, start + 2000);
  event(
    'game_round_summary',
    { ...progress, round_id: round2, cleared: 490, completed: true },
    start + 3000,
  );
  event(
    'page_summary',
    { ...common, snapshot_seq: 1, game_available: true, product_version: 'release-B' },
    start + 4000,
  );
  event(
    'game_round_summary',
    { ...progress, round_id: randomUUID(), synthetic: true },
    start + 5000,
  );
  event(
    'game_round_summary',
    { ...progress, round_id: randomUUID(), access_type: 'automated' },
    start + 6000,
  );
  event(
    'game_round_summary',
    { round_id: randomUUID(), page_id: page, snapshot_seq: 1 },
    start + 7000,
  );
  event('export_progress', { ...common, job: 1, format: 'pdf', done: 5, files: 10 }, start + 8000);
  const config = {
    mode: 'objects',
    objectKeys: ['round_id'],
    sequence: 'snapshot_seq',
    groupBy: ['mode'],
    steps: [{ event: 'game_round_summary', conditions: [] }],
    numerator: 'cleared',
    denominator: 'total',
  };
  const body = {
    startAt: start,
    endAt: start + 10000,
    config,
    sample: 'natural',
    accessType: 'all',
  };
  await request(path, null, 401, 'POST', body);
  await request(path.replace(website, foreign), token, 403, 'POST', body);
  const result = await request(path, token, 200, 'POST', body);
  assert.equal(result.total.count, 4);
  assert.equal(result.quality.unmarked, 1);
  assert.equal(result.quality.unknownAccess, 1);
  assert.equal(JSON.stringify(result).includes(round1), false);
  const strict = await request(path, token, 200, 'POST', { ...body, sample: 'marked' });
  assert.equal(strict.total.count, 3);
  const all = await request(path, token, 200, 'POST', { ...body, sample: 'all' });
  assert.equal(all.total.count, 5);
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL });
  const tab = await browser.newPage({
    locale: 'en-US',
    timezoneId: 'UTC',
    viewport: { width: 1440, height: 980 },
  });
  await tab.route('**/*', r =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  await tab.addInitScript(t => localStorage.setItem('formami.auth', JSON.stringify(t)), token);
  tab.setDefaultTimeout(8000);
  const errors = [];
  tab.on('pageerror', e => errors.push(e.name));
  await tab.goto(`${base}/websites/${website}/events`);
  const button = name => tab.getByRole('button', { name, exact: true });
  const label = name => tab.getByLabel(name, { exact: true });
  const fill = (name, value) => label(name).fill(value);
  const run = async () => {
    const [response] = await Promise.all([
      tab.waitForResponse(r => r.url() === base + path),
      button('Run analysis').click(),
    ]);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const screenshot = async name => {
    await tab
      .getByRole('region', { name: /^(Results|分析结果)$/ })
      .evaluate(el => el.scrollIntoView({ block: 'start' }));
    await tab.screenshot({ path: `${directory}/${name}.png`, fullPage: true });
  };
  await tab.getByRole('tab', { name: 'Behavior explorer' }).click();
  const select = (name, value) =>
    tab.getByRole('combobox', { name, exact: true }).selectOption(value);
  await select('Access type', 'manual');
  await fill('Event', 'game_round_summary');
  await button('+ Object key').click();
  await fill('Object key 1', 'round_id');
  await button('+ Group by').click();
  await fill('Group by 1', 'mode');
  await fill('Sequence', 'snapshot_seq');
  await fill('Numerator', 'cleared');
  await fill('Denominator', 'total');
  await fill('Duration field', 'duration_ms');
  await fill('Duration unit', 'ms');
  await fill('Setup name', 'Rounds');
  await button('Save setup').click();
  const objects = await run();
  assert.equal(objects.total.count, 2);
  assert.equal(objects.total.repeatVisits, 1);
  assert.deepEqual(objects.total.distribution, [1, 0, 0, 0, 1, 0]);
  assert.equal(objects.details[0].snapshots, 2);
  await tab.getByText('Small sample', { exact: true }).first().waitFor();
  await tab.getByText('urchin', { exact: true }).first().waitFor();
  await screenshot('objects');
  await button('Ordered funnel').click();
  await fill('Step 1 · Event', '$pageview');
  await fill('Step 2 · Event', 'game_round_summary');
  await label('First occurrence key (optional)').nth(1).fill('round_id');
  await button('+ Condition').first().click();
  await fill('Condition field', 'game_available');
  await fill('Value', 'true');
  await select('Link to earlier step', '0');
  await fill('Current field', 'page_id');
  await fill('Equals earlier field', 'page_id');
  await label('Link latest properties').check();
  await fill('Source event', 'page_summary');
  await fill('Shared key', 'page_id');
  await fill('Source sequence', 'snapshot_seq');
  await fill('Group by 1', 'product_version');
  await button('+ Add step').click();
  await fill('Step 3 · Event', 'game_round_summary');
  await tab.getByRole('combobox', { name: 'Link to earlier step' }).last().selectOption('1');
  await label('Current field').last().fill('round_id');
  await label('Equals earlier field').last().fill('round_id');
  const addCondition = async (field, value, compare = false) => {
    await button('+ Condition').last().click();
    await label('Condition field').last().fill(field);
    if (compare)
      await tab.getByRole('combobox', { name: 'Compare with' }).last().selectOption('field');
    await label(compare ? 'Other field' : 'Value')
      .last()
      .fill(value);
  };
  await addCondition('completed', 'true');
  await addCondition('scope', 'full');
  await addCondition('cleared', 'total', true);
  await addCondition('total', 'full_total', true);
  assert.deepEqual((await run()).total.steps, [1, 1, 0]);
  await label('Allow the same record to complete the previous and current steps').last().check();
  const funnel = await run();
  assert.deepEqual(funnel.total.steps, [1, 1, 1]);
  await tab.getByText(/cleared = total · total = full_total/).waitFor();
  await tab.getByText('release-B', { exact: true }).first().waitFor();
  await screenshot('funnel');
  await fill('Setup name', 'Funnel');
  await button('Save setup').click();
  await tab.reload();
  await select('Saved setups', 'Rounds');
  assert.equal(await label('Sequence').inputValue(), 'snapshot_seq');
  await fill('Event', 'export_progress');
  await fill('Object key 1', 'job');
  await fill('Group by 1', 'format');
  await fill('Sequence', '');
  await fill('Numerator', 'done');
  await fill('Denominator', 'files');
  await fill('Duration field', '');
  const exports = await run();
  assert.deepEqual(exports.total.distribution, [0, 0, 1, 0, 0, 0]);
  await tab.getByText('pdf', { exact: true }).first().waitFor();
  await tab.setViewportSize({ width: 390, height: 844 });
  await screenshot('mobile');
  await fill('Event', 'not_recorded');
  assert.equal((await run()).total.count, 0);
  await tab.getByText('No matching data').waitFor();
  await tab.setViewportSize({ width: 1580, height: 1024 });
  await tab.evaluate(() => localStorage.setItem('formami.locale', JSON.stringify('zh-CN')));
  await tab.reload();
  await tab.getByRole('tab', { name: '行为分析' }).waitFor();
  for (const name of ['Rounds', 'Funnel']) {
    await select('复用配置', name);
    await button('运行分析').click();
    await tab
      .getByText(name === 'Rounds' ? 'urchin' : 'release-B', { exact: true })
      .first()
      .waitFor();
    await screenshot(`zh-${name}`);
  }
  assert.deepEqual(errors, []);
  console.log(`Explorer HTTP + Chromium checks passed. Evidence in ${directory}`);
} finally {
  await browser?.close();
  sql(`BEGIN;
    DELETE FROM event_data WHERE website_id=${q(website)};
    DELETE FROM website_event WHERE website_id=${q(website)};
    DELETE FROM session WHERE website_id=${q(website)};
    DELETE FROM website WHERE website_id IN (${q(website)},${q(foreign)});
    DELETE FROM "user" WHERE user_id IN (${q(owner)},${q(other)}); COMMIT;`);
  assert.equal(
    sql(`SELECT count(*) FROM "user" WHERE user_id IN (${q(owner)},${q(other)});`).trim(),
    '0',
  );
}
