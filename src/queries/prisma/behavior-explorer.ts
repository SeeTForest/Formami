import type { BehaviorExplorerRequest } from '@/app/api/websites/[websiteId]/behavior-explorer/schema';
import type { PrismaClient } from '@/generated/prisma/client';
import { analyzeBehavior } from '@/lib/behavior-explorer';
import type { ExplorerConfig, ExplorerRow } from '@/lib/behavior-explorer-types';
import prisma from '@/lib/prisma';

const maxEvents = 20000;
export class BehaviorExplorerCapacityError extends Error {}

// Fetch only fields referenced by the current analysis, never entire property bags.
function propertyKeys(config: ExplorerConfig) {
  const fields = new Set([
    'access_type',
    'synthetic',
    'run_id',
    config.lookup?.key,
    config.lookup?.sequence,
    ...config.objectKeys,
    ...config.groupBy,
    config.sequence,
    config.numerator,
    config.denominator,
    config.duration,
  ]);
  for (const step of config.steps) {
    if (step.firstBy) fields.add(step.firstBy);
    for (const condition of step.conditions) {
      fields.add(condition.field);
      if (condition.otherField) fields.add(condition.otherField);
    }
    if (step.match) {
      fields.add(step.match.field);
      fields.add(step.match.previousField);
    }
  }
  return [...fields].filter(key => key && key !== '$path' && key !== '$referrer');
}

export function behaviorExplorerSql(websiteId: string, request: BehaviorExplorerRequest) {
  const { startAt, endAt, config } = request;
  const events = new Set(config.steps.map(step => step.event));
  if (config.lookup) events.add(config.lookup.event);
  const includePages = events.delete('$pageview');
  return {
    values: [
      websiteId,
      new Date(startAt),
      new Date(endAt),
      [...events],
      includePages,
      maxEvents + 1,
      propertyKeys(config),
    ],
    // Bound the event set before joining attributes. Preserve sub-millisecond ordering
    // in PostgreSQL instead of round-tripping timestamptz through a JS Date.
    sql: `WITH selected AS MATERIALIZED (
      SELECT w.event_id, w.visit_id, w.created_at, w.url_path, w.referrer_domain,
        CASE WHEN w.event_type=1 THEN '$pageview' ELSE w.event_name END AS event_name
      FROM website_event w
      WHERE w.website_id=$1::uuid
        AND ((w.event_type=1 AND $5::boolean) OR (w.event_type=2 AND w.event_name=ANY($4::text[])))
        AND w.created_at>=GREATEST($2::timestamptz,
          (SELECT reset_at FROM website WHERE website_id=$1::uuid))
        AND w.created_at<$3::timestamptz
      ORDER BY w.created_at, w.event_id LIMIT $6
    )
    SELECT s.visit_id AS visit, (EXTRACT(EPOCH FROM s.created_at)*1000)::double precision AS "time",
      s.event_name AS event,
      jsonb_strip_nulls(COALESCE(jsonb_object_agg(d.data_key,
        CASE WHEN d.data_type=2 THEN to_jsonb(d.number_value)
             WHEN d.data_type=3 AND d.string_value IN ('true','false') THEN to_jsonb(d.string_value='true')
             WHEN d.data_type IN (1,4) THEN to_jsonb(d.string_value) END
      ) FILTER (WHERE d.data_key IS NOT NULL), '{}'::jsonb) ||
        jsonb_build_object('$path',split_part(split_part(s.url_path,'?',1),'#',1),
                           '$referrer',s.referrer_domain)) AS props
    FROM selected s LEFT JOIN event_data d
      ON d.website_id=$1::uuid AND d.website_event_id=s.event_id AND d.data_key=ANY($7::text[])
    GROUP BY s.event_id, s.visit_id, s.created_at, s.event_name, s.url_path, s.referrer_domain
    ORDER BY s.created_at, s.event_id`,
  };
}

type StoredRow = Pick<ExplorerRow, 'visit' | 'time' | 'event' | 'props'>;

export async function getBehaviorExplorer(websiteId: string, request: BehaviorExplorerRequest) {
  const { sql, values } = behaviorExplorerSql(websiteId, request);
  const records = await (prisma.client as PrismaClient).$transaction(
    async tx => {
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '10s'");
      return tx.$queryRawUnsafe<StoredRow[]>(sql, ...values);
    },
    { timeout: 15000 },
  );
  if (records.length > maxEvents) throw new BehaviorExplorerCapacityError();

  const rows: ExplorerRow[] = [];
  for (const record of records) {
    const { access_type, synthetic } = record.props;
    const accessType =
      access_type === 'manual' || access_type === 'automated' ? access_type : 'unknown';
    if (request.accessType !== 'all' && request.accessType !== accessType) continue;
    if (request.sample === 'natural' && synthetic === true) continue;
    if (request.sample === 'marked' && synthetic !== false) continue;
    rows.push({
      ...record,
      visit: JSON.stringify([record.visit, record.props.run_id ?? null]),
      accessType,
      synthetic: typeof synthetic === 'boolean' ? synthetic : null,
    });
  }
  return analyzeBehavior(request.config, rows);
}
