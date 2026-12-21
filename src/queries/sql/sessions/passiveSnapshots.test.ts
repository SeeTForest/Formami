import { afterEach, describe, expect, test, vi } from 'vitest';

const passiveSQL =
  "coalesce(event_name, '') not in ('page_summary', 'game_round_summary', 'game_config_summary', 'blog_diagnostic')";
afterEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe.each(['prisma', 'clickhouse'] as const)('%s session snapshot exclusion', mode => {
  test.each(['getWebsiteSession', 'getWebsiteSessions'] as const)(
    '%s excludes passive rows before computing bounds',
    async queryName => {
      vi.resetModules();
      const rawQuery = vi.fn().mockResolvedValue([]);
      const pagedRawQuery = vi.fn().mockResolvedValue({ data: [], count: 0 });
      const adapter = {
        rawQuery,
        pagedRawQuery,
        getTimestampDiffSQL: () => '0',
        getDateStringSQL: (sql: string) => sql,
        parseFilters: () => ({ filterQuery: '', dateQuery: '', cohortQuery: '', queryParams: {} }),
      };
      vi.doMock('@/lib/db', () => ({
        PRISMA: 'prisma',
        CLICKHOUSE: 'clickhouse',
        runQuery: (queries: any) => queries[mode](),
      }));
      vi.doMock('@/lib/prisma', () => ({ default: adapter }));
      vi.doMock('@/lib/clickhouse', () => ({ default: adapter }));
      if (queryName === 'getWebsiteSession') {
        const { getWebsiteSession } = await import('./getWebsiteSession');
        await getWebsiteSession('website-1', 'session-1');
      } else {
        const { getWebsiteSessions } = await import('./getWebsiteSessions');
        await getWebsiteSessions('website-1', {});
      }
      const sql = (rawQuery.mock.calls[0] || pagedRawQuery.mock.calls[0])[0];
      expect(sql).toContain(
        mode === 'prisma'
          ? passiveSQL.replace('event_name', 'website_event.event_name')
          : passiveSQL,
      );
      expect(sql).not.toContain('from website_event_stats_hourly');
      expect(sql).toContain('from website_event');
    },
  );
});
