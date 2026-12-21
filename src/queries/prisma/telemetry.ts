import type { z } from 'zod';
import type { telemetryQuerySchema } from '@/app/api/websites/[websiteId]/telemetry/schema';
import type { PrismaClient } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import {
  summarizeTelemetry,
  TELEMETRY_MAX_EVENTS,
  type TelemetryRow,
  telemetryNames,
  telemetryPropertyKeys,
} from '@/lib/telemetry-summary';

export function telemetrySql(
  websiteId: string,
  query: z.infer<typeof telemetryQuerySchema>,
  now = Date.now(),
) {
  const snapshotAt = Math.min(query.snapshotAt ?? now, now);
  return {
    snapshotAt,
    values: [
      websiteId,
      new Date(query.startAt),
      new Date(Math.min(query.endAt, snapshotAt)),
      telemetryNames,
      telemetryPropertyKeys,
      TELEMETRY_MAX_EVENTS + 1,
    ],
    sql: `WITH selected AS MATERIALIZED (
      SELECT event_id,CASE WHEN event_type=1 THEN 'pageview' ELSE event_name END AS event_name,
        created_at,visit_id,utm_source,utm_medium FROM website_event w
      WHERE website_id=$1::uuid AND ((event_type=2 AND event_name=ANY($4::text[]))
        OR (event_type=1 AND EXISTS (SELECT 1 FROM event_data pv
          WHERE pv.website_id=$1::uuid AND pv.website_event_id=w.event_id AND pv.data_key='page_id')))
      AND created_at>=GREATEST($2::timestamptz,COALESCE((SELECT reset_at FROM website WHERE website_id=$1::uuid),$2::timestamptz))
      AND created_at<$3::timestamptz ORDER BY created_at,event_id LIMIT $6
    ) SELECT s.visit_id AS "visitId",s.event_id AS "eventId",s.event_name AS "eventName",s.created_at AS "createdAt",
      s.utm_source AS "utmSource",s.utm_medium AS "utmMedium",
      COALESCE(jsonb_object_agg(d.data_key,CASE WHEN d.data_type=2 THEN to_jsonb(d.number_value)
        WHEN d.data_type=3 AND d.string_value IN ('true','false') THEN to_jsonb(d.string_value='true')
        ELSE to_jsonb(d.string_value) END) FILTER(WHERE d.data_key IS NOT NULL),'{}'::jsonb) AS properties
      FROM selected s LEFT JOIN event_data d ON d.website_event_id=s.event_id AND d.website_id=$1::uuid
        AND d.data_key=ANY($5::text[]) GROUP BY s.event_id,s.event_name,s.created_at,s.visit_id,s.utm_source,s.utm_medium ORDER BY s.created_at,s.event_id`,
  };
}
export async function getTelemetry(websiteId: string, query: z.infer<typeof telemetryQuerySchema>) {
  const plan = telemetrySql(websiteId, query);
  const rows = await (prisma.client as PrismaClient).$transaction(
    async tx => {
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '10s'");
      return tx.$queryRawUnsafe<TelemetryRow[]>(plan.sql, ...plan.values);
    },
    { timeout: 15000 },
  );
  return summarizeTelemetry(rows, {
    ...query,
    synthetic: query.synthetic ?? false,
    snapshotAt: plan.snapshotAt,
  });
}
