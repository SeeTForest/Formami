import { beforeEach, expect, test, vi } from 'vitest';
import { ExplorerCapacityError } from '@/lib/behavior-explorer';
import { behaviorExplorerSql } from '@/queries/prisma/behavior-explorer';
import { POST } from './route';
import { type BehaviorExplorerRequest, behaviorExplorerSchema } from './schema';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  permission: vi.fn(),
  relational: vi.fn(),
  read: vi.fn(),
  setTimeout: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ checkAuth: mocks.auth }));
vi.mock('@/lib/load', () => ({}));
vi.mock('@/queries/prisma', () => ({}));
vi.mock('@/lib/db', () => ({ isRelationalOnly: mocks.relational }));
vi.mock('@/permissions', () => ({ canViewWebsiteSectionRows: mocks.permission }));
vi.mock('@/lib/prisma', () => ({
  default: {
    client: {
      $transaction: fn => fn({ $executeRawUnsafe: mocks.setTimeout, $queryRawUnsafe: mocks.read }),
    },
  },
}));

const id = '11111111-1111-4111-8111-111111111111';
const user = { id: 'member' };
const input: BehaviorExplorerRequest = {
  startAt: 0,
  endAt: 120000,
  accessType: 'all',
  sample: 'natural',
  config: {
    mode: 'objects',
    steps: [{ event: 'example', conditions: [] }],
    groupBy: [],
    objectKeys: [],
  },
};
const call = (data: unknown = input, headers = {}, websiteId = id) =>
  POST(
    new Request(`https://example.org/api/websites/${websiteId}/behavior-explorer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(data),
    }),
    { params: Promise.resolve({ websiteId }) },
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user });
  mocks.permission.mockResolvedValue(true);
  mocks.relational.mockReturnValue(true);
  mocks.read.mockResolvedValue([]);
});

test('rejects invalid website, config, sample, access type and unsafe windows before reading', async () => {
  for (const patch of [
    { endAt: 0 },
    { startAt: -1 },
    { startAt: 0.5 },
    { endAt: '3000' },
    { endAt: 367 * 86400000 },
    { accessType: 'other' },
    { sample: 'data' },
    { config: { ...input.config, steps: [] } },
    { websiteId: id },
  ]) {
    expect((await call({ ...input, ...patch })).status).toBe(400);
  }
  expect((await call(input, {}, 'invalid')).status).toBe(400);
  expect(behaviorExplorerSchema.safeParse({ ...input, endAt: 366 * 86400000 }).success).toBe(true);
  expect(mocks.read).not.toHaveBeenCalled();
});

test('rejects anonymous, share, mixed-key, pending 2FA and cross-site reads', async () => {
  mocks.auth.mockResolvedValueOnce(null);
  expect((await call()).status).toBe(401);
  for (const auth of [
    { shareToken: {} },
    { user, shareToken: {} },
    { user, twoFactorSetupPending: true },
  ]) {
    mocks.auth.mockResolvedValueOnce(auth);
    expect((await call()).status).toBe(403);
  }
  mocks.auth.mockResolvedValue({ user, authType: 'api-key' });
  for (const prefix of ['formami', 'umami']) {
    expect((await call(input, { [`x-${prefix}-access-key`]: 'collector' })).status).toBe(401);
    expect((await call(input, { [`x-${prefix}-share-token`]: 'share' })).status).toBe(403);
  }
  mocks.permission.mockResolvedValue(false);
  expect((await call()).status).toBe(403);
  expect(mocks.permission).toHaveBeenCalledWith({ user, authType: 'api-key' }, id, 'events');
  expect(mocks.read).not.toHaveBeenCalled();
});

test('binds website, half-open time, selected events and only referenced keys as parameters', () => {
  const event = "example's second event";
  const config = {
    ...input.config,
    steps: [
      { event: '$pageview', conditions: [] },
      {
        event,
        conditions: [{ field: 'current', op: 'eq' as const, otherField: 'goal' }],
        match: { step: 0, field: 'previous', previousField: 'origin' },
      },
      { event, conditions: [] },
    ],
    groupBy: ['$path', '$referrer', 'variant'],
    lookup: { event: 'reference', key: 'item', sequence: 'revision' },
  };
  const { sql, values } = behaviorExplorerSql(id, { ...input, config });
  expect(sql).not.toContain(event);
  expect(sql).not.toContain(id);
  expect(sql).toContain('d.website_id=$1::uuid');
  expect(sql).toContain('w.website_id=$1::uuid');
  expect(sql).toContain('reset_at');
  expect(sql).toContain('w.created_at<$3');
  expect(values.slice(0, 6)).toEqual([
    id,
    new Date(0),
    new Date(120000),
    [event, 'reference'],
    true,
    20001,
  ]);
  expect(new Set(values[6] as string[])).toEqual(
    new Set([
      'synthetic',
      'access_type',
      'run_id',
      'item',
      'revision',
      'current',
      'goal',
      'previous',
      'origin',
      'variant',
    ]),
  );
  expect(behaviorExplorerSql(id, input).values[4]).toBe(false);
});

test.each([
  ['natural', 'all', 2, 1, 1],
  ['marked', 'all', 1, 0, 0],
  ['all', 'all', 3, 1, 1],
  ['natural', 'automated', 0, 0, 0],
  ['all', 'manual', 1, 0, 0],
  ['all', 'unknown', 1, 1, 1],
])(
  'applies sample %s and access %s without exposing raw records',
  async (sample, accessType, rows, unmarked, unknown) => {
    mocks.read.mockResolvedValue(
      [
        { access_type: 'manual', synthetic: false },
        { access_type: 'automated', synthetic: true },
        {},
      ].map((props, i) => ({ visit: `private-visit-${i}`, time: i, event: 'example', props })),
    );
    const response = await call({ ...input, sample, accessType });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.quality).toMatchObject({ rows, unmarked, unknownAccess: unknown });
    expect(JSON.stringify(result)).not.toContain('private-visit');
    expect(mocks.setTimeout).toHaveBeenCalledWith("SET LOCAL statement_timeout = '10s'");
  },
);

test('separates marked test runs that share a visit', async () => {
  mocks.read.mockResolvedValue(
    ['first', 'second'].map(run_id => ({
      visit: 'same',
      time: 100,
      event: 'example',
      props: { run_id, synthetic: true },
    })),
  );
  const response = await call({ ...input, sample: 'all' });
  expect((await response.json()).total.visits).toBe(2);
});

test('distinguishes association capacity from event count', async () => {
  mocks.read.mockRejectedValueOnce(new ExplorerCapacityError());
  const response = await call();
  expect(response.status).toBe(413);
  expect((await response.json()).error.code).toBe('behavior-explorer-association-capacity');
});

test('refuses over-capacity reads before filtering and redacts failures', async () => {
  mocks.read.mockResolvedValueOnce(new Array(20001));
  expect((await call()).status).toBe(413);
  mocks.read.mockRejectedValueOnce(new Error('private SQL diagnostics'));
  const response = await call();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('private SQL');
  mocks.relational.mockReturnValue(false);
  expect((await call()).status).toBe(503);
  expect(mocks.read).toHaveBeenCalledTimes(2);
});
