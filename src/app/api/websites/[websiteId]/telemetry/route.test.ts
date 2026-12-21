import { beforeEach, expect, test, vi } from 'vitest';
import { TelemetryCapacityError } from '@/lib/telemetry-summary';
import { GET } from './route';
import { telemetryQuerySchema } from './schema';

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'x' } } as any,
  permission: vi.fn(),
  get: vi.fn(),
  relational: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ isRelationalOnly: mocks.relational }));
vi.mock('@/lib/request', () => ({
  parseRequest: async (req: Request, schema: any) => {
    const p = schema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    return {
      auth: mocks.auth,
      query: p.data,
      error: !mocks.auth
        ? () => new Response(null, { status: 401 })
        : !p.success
          ? () => new Response(null, { status: 400 })
          : null,
    };
  },
}));
vi.mock('@/permissions', () => ({ canViewWebsiteSectionRows: mocks.permission }));
vi.mock('@/queries/prisma/telemetry', () => ({ getTelemetry: mocks.get }));
const call = (query = 'startAt=0&endAt=2000', headers = {}) =>
  GET(
    new Request(
      `https://example.com/api/websites/11111111-1111-4111-8111-111111111111/telemetry?${query}`,
      { headers },
    ),
    { params: Promise.resolve({ websiteId: '11111111-1111-4111-8111-111111111111' }) },
  );
beforeEach(() => {
  mocks.auth = { user: { id: 'x' } };
  mocks.permission.mockReset().mockResolvedValue(true);
  mocks.get.mockReset().mockResolvedValue({});
  mocks.relational.mockReturnValue(true);
});
test.each(['anonymous', 'share', 'other', 'collector'])(
  'denies %s before reading telemetry',
  async kind => {
    if (kind === 'anonymous') mocks.auth = null;
    if (kind === 'share') mocks.auth = { shareToken: {} };
    if (kind === 'other') mocks.permission.mockResolvedValue(false);
    const response = await call(
      undefined,
      kind === 'collector' ? { 'x-formami-access-key': 'no' } : {},
    );
    expect(response.status).toBe(['anonymous', 'collector'].includes(kind) ? 401 : 403);
    expect(mocks.get).not.toHaveBeenCalled();
  },
);
test('validates bounded halfopen windows, filters and test-run combinations', () => {
  for (const input of [
    { startAt: 2, endAt: 1 },
    { startAt: 1, endAt: 1 },
    { startAt: 0, endAt: 367 * 86400000 },
    { startAt: 0, endAt: 2, limit: 501 },
    { startAt: 0, endAt: 2, unknown: 'x' },
    { startAt: 0, endAt: 2, runId: '11111111-1111-4111-8111-111111111111' },
  ])
    expect(telemetryQuerySchema.safeParse(input).success).toBe(false);
  expect(telemetryQuerySchema.parse({ startAt: 0, endAt: 2 }).synthetic).toBe(false);
});
test('capacity and unavailable backends fail without exposing diagnostics', async () => {
  mocks.get.mockRejectedValue(new TelemetryCapacityError());
  expect((await call()).status).toBe(413);
  mocks.get.mockRejectedValue(new Error('private database info'));
  const r = await call();
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain('private');
  mocks.relational.mockReturnValue(false);
  mocks.get.mockClear();
  expect((await call()).status).toBe(503);
  expect(mocks.get).not.toHaveBeenCalled();
});
