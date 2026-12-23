import { z } from 'zod';
import { summarizeBehavior } from './telemetry-behavior';

const count = z.number().int().min(0).max(1000000);
const sequence = z.number().int().min(1).max(1000000);
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const duration = z.number().int().min(0).max(86400000);
const key = z
  .string()
  .max(120)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,119}$/);
const sound = z.enum(['felt-piano', 'handpan', 'cosmic-tide', 'warm-drops']);
const accessType = z.enum(['manual', 'automated', 'unknown']);
const common = {
  access_type: accessType.default('unknown'),
  page_id: uuid,
  synthetic: z.boolean(),
  run_id: uuid.optional(),
};
const pageView = z.object({ ...common, access_type: accessType.optional() });
const snapshot = { ...common, snapshot_seq: sequence };
export const telemetrySchemas = {
  blog_diagnostic: z.object({
    ...common,
    action_id: uuid,
    kind: z.enum(['rage_click', 'dead_click', 'feature_error']),
    feature: z.enum(['navigation', 'reading', 'search', 'copy', 'feedback']),
  }),
  page_summary: z
    .object({
      ...snapshot,
      visible_ms: duration,
      active_ms: duration,
      depth_pct: z.number().int().min(0).max(100),
      zoom_count: count.optional(),
      drag_count: count.optional(),
      entry_domain: z
        .string()
        .max(200)
        .regex(
          /^(unknown|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/,
        )
        .optional(),
      entry_channel: z
        .enum([
          'unknown',
          'referral',
          'internal',
          'organic',
          'social',
          'email',
          'paid',
          'other',
          'ai',
          'video',
          'community',
        ])
        .optional(),
      previous_key: key.optional(),
      page_key: key,
      game_available: z.boolean(),
      is_article: z.boolean().optional(),
      scrolled: z.boolean(),
    })
    .refine(v => v.active_ms <= v.visible_ms),
  game_round_summary: z
    .object({
      ...snapshot,
      round_id: uuid,
      mode: z.enum(['black-hole', 'urchin']),
      start_kind: z.enum(['default', 'selected']),
      scope: z.enum(['full', 'recent', 'filtered']),
      total: count,
      cleared: count,
      full_total: count,
      duration_ms: duration,
      completed: z.boolean(),
      reason: z.enum([
        'start',
        'progress',
        'hidden',
        'exit',
        'restore',
        'switch',
        'complete',
        'pagehide',
      ]),
      sound_scheme: sound,
      muted: z.boolean(),
      initial_scheme: sound,
      initial_muted: z.boolean(),
      scheme_changes: count,
      mute_changes: count,
      chord_size: z.number().int().min(0).max(3),
      guide_opened: z.boolean(),
    })
    .refine(
      v =>
        v.total > 0 &&
        v.cleared > 0 &&
        v.cleared <= v.total &&
        v.total <= v.full_total &&
        v.completed === (v.cleared === v.total),
    ),
  game_config_summary: z.object({
    ...snapshot,
    round_id: uuid,
    config_seq: sequence,
    sound_scheme: sound,
    muted: z.boolean(),
    cleared: count,
    duration_ms: duration,
  }),
  blog_interaction: z.object({
    ...common,
    action_id: uuid,
    // Bad optional ordering evidence must not discard an otherwise valid action.
    action_seq: sequence.optional().catch(undefined),
    round_id: uuid.optional(),
    action: z.enum([
      'search',
      'search_empty',
      'search_click',
      'topic',
      'wikilink',
      'related',
      'toc',
      'copy',
      'profile',
      'project',
      'contact',
      'feedback',
      'atlas_preview',
      'atlas_read',
      'game_guide',
      'game_list',
      'game_replay',
      'featured',
    ]),
    target_key: key.optional(),
    result_count: count.optional(),
    position: count.optional(),
  }),
};
export const telemetryNames = Object.keys(telemetrySchemas);
export const telemetryPropertyKeys = [
  ...new Set([
    ...Object.keys(common),
    'game_available',
    'is_article',
    'kind',
    'feature',
    'scrolled',
    'start_kind',
    'snapshot_seq',
    'visible_ms',
    'active_ms',
    'depth_pct',
    'zoom_count',
    'drag_count',
    'entry_domain',
    'entry_channel',
    'previous_key',
    'page_key',
    'round_id',
    'mode',
    'scope',
    'total',
    'cleared',
    'full_total',
    'duration_ms',
    'completed',
    'reason',
    'sound_scheme',
    'muted',
    'initial_scheme',
    'initial_muted',
    'scheme_changes',
    'mute_changes',
    'chord_size',
    'guide_opened',
    'config_seq',
    'action_id',
    'action_seq',
    'action',
    'target_key',
    'result_count',
    'position',
  ]),
];
export type TelemetryRow = {
  visitId?: string;
  utmSource?: string;
  utmMedium?: string;
  eventId: string;
  eventName: string;
  createdAt: Date | string;
  properties: Record<string, unknown>;
};
export type TelemetryOptions = {
  accessType?: 'manual' | 'automated' | 'unknown';
  synthetic: boolean;
  runId?: string;
  limit: number;
  offset: number;
  snapshotAt: number;
};
export const TELEMETRY_MAX_EVENTS = 20000;
export class TelemetryCapacityError extends Error {}

/** Latest cumulative snapshot wins. Raw event properties never escape the allowlist. */
export function summarizeTelemetry(rows: TelemetryRow[], options: TelemetryOptions) {
  if (rows.length > TELEMETRY_MAX_EVENTS) throw new TelemetryCapacityError();
  const latest = new Map<string, TelemetryRow>();
  const timeline: TelemetryRow[] = [];
  let invalidEvents = 0;
  for (const row of rows) {
    const pv = row.eventName === 'pageview';
    const schema = pv ? pageView : telemetrySchemas[row.eventName as keyof typeof telemetrySchemas];
    const parsed = schema?.safeParse(row.properties);
    if (!parsed?.success || (parsed.data.synthetic ? !parsed.data.run_id : !!parsed.data.run_id)) {
      invalidEvents++;
      continue;
    }
    const p = parsed.data as Record<string, any>;
    if (
      p.synthetic !== options.synthetic ||
      (!pv && options.accessType && p.access_type !== options.accessType) ||
      (options.runId && p.run_id !== options.runId)
    )
      continue;
    timeline.push({ ...row, properties: p });
    if (pv) continue;
    const identity = [
      row.eventName,
      p.synthetic,
      p.run_id || '',
      row.eventName === 'page_summary' ? p.page_id : '',
      row.eventName !== 'blog_interaction' ? p.round_id || '' : '',
      p.config_seq ?? '',
      p.action_id || '',
    ].join('|');
    const previous = latest.get(identity);
    const seq = (p.snapshot_seq ?? 0) as number;
    const prevSeq = (previous?.properties.snapshot_seq ?? 0) as number;
    const time = +new Date(row.createdAt);
    const previousTime = previous ? +new Date(previous.createdAt) : 0;
    if (
      !previous ||
      seq > prevSeq ||
      (seq === prevSeq &&
        (time > previousTime || (time === previousTime && row.eventId > previous.eventId)))
    ) {
      latest.set(identity, { ...row, properties: p });
    }
  }
  const all = [...latest.values()].sort(
    (a, b) => a.eventName.localeCompare(b.eventName) || a.eventId.localeCompare(b.eventId),
  );
  const pageGroup = (p: Record<string, unknown>) => `${p.run_id || ''}|${p.page_id}`;
  const pages = new Map(
    all
      .filter(r => r.eventName === 'page_summary')
      .map(r => [pageGroup(r.properties), r.properties]),
  );
  const rounds = all.filter(r => r.eventName === 'game_round_summary');
  const perPage = new Map<
    string,
    { pageId: string; rounds: number; completedViews: number; completedFullGraphs: number }
  >();
  for (const row of rounds) {
    const p = row.properties;
    const id = pageGroup(p);
    const item = perPage.get(id) || {
      pageId: p.page_id as string,
      rounds: 0,
      completedViews: 0,
      completedFullGraphs: 0,
    };
    item.rounds++;
    if (p.completed) {
      item.completedViews++;
      if (p.scope === 'full' && p.total === p.full_total) item.completedFullGraphs++;
    }
    perPage.set(id, item);
  }
  const sum = (items: TelemetryRow[], k: string) =>
    items.reduce((n, r) => n + Number(r.properties[k] || 0), 0);
  const pageRows = all.filter(r => r.eventName === 'page_summary');
  const byPage = [...perPage.values()];
  const visits = new Map<string, { exposed: boolean; rounds: number; completed: number }>();
  for (const row of all) {
    if (!row.visitId) continue;
    const visitKey = `${row.properties.run_id || ''}|${row.visitId}`;
    const v = visits.get(visitKey) || { exposed: false, rounds: 0, completed: 0 };
    if (row.eventName === 'page_summary' && row.properties.game_available === true)
      v.exposed = true;
    if (row.eventName === 'game_round_summary') {
      v.rounds++;
      if (
        row.properties.completed &&
        row.properties.scope === 'full' &&
        row.properties.total === row.properties.full_total
      )
        v.completed++;
    }
    visits.set(visitKey, v);
  }
  const byVisit = [...visits.values()];
  const data = all.slice(options.offset, options.offset + options.limit).map(row => ({
    eventId: row.eventId,
    eventName: row.eventName,
    properties: row.properties,
    createdAt: new Date(row.createdAt).toISOString(),
    roundCounts: perPage.get(pageGroup(row.properties)) || null,
    attribution: {
      entryDomain: pages.get(pageGroup(row.properties))?.entry_domain || 'unknown',
      entryChannel: pages.get(pageGroup(row.properties))?.entry_channel || 'unknown',
      pageKey: pages.get(pageGroup(row.properties))?.page_key || null,
    },
    ...(row.eventName === 'game_round_summary'
      ? { progressPct: (Number(row.properties.cleared) / Number(row.properties.total)) * 100 }
      : {}),
  }));
  return {
    data,
    behavior: summarizeBehavior(timeline, all, options.accessType),
    totals: {
      diagnostics: all.filter(r => r.eventName === 'blog_diagnostic').length,
      exposedVisits: byVisit.filter(v => v.exposed).length,
      participatingVisits: byVisit.filter(v => v.rounds > 0).length,
      replayingVisits: byVisit.filter(v => v.rounds > 1).length,
      visitsWithOneFullClear: byVisit.filter(v => v.completed === 1).length,
      visitsWithTwoFullClears: byVisit.filter(v => v.completed === 2).length,
      visitsWithThreeOrMoreFullClears: byVisit.filter(v => v.completed >= 3).length,
      pages: pageRows.length,
      gameAvailablePages: pageRows.filter(r => r.properties.game_available === true).length,
      participatingPages: perPage.size,
      rounds: rounds.length,
      interactions: all.filter(r => r.eventName === 'blog_interaction').length,
      configurations: all.filter(r => r.eventName === 'game_config_summary').length,
      cleared: sum(rounds, 'cleared'),
      durationMs: sum(rounds, 'duration_ms'),
      visibleMs: sum(pageRows, 'visible_ms'),
      activeMs: sum(pageRows, 'active_ms'),
      completedViews: byPage.reduce((n, r) => n + r.completedViews, 0),
      completedFullGraphs: byPage.reduce((n, r) => n + r.completedFullGraphs, 0),
      pagesWithMultipleFullClears: byPage.filter(r => r.completedFullGraphs >= 2).length,
    },
    pagination: {
      ...options,
      totalGroups: all.length,
      nextOffset: options.offset + data.length < all.length ? options.offset + data.length : null,
    },
    diagnostics: { rawEvents: rows.length, invalidEvents, maxEvents: TELEMETRY_MAX_EVENTS },
    semantics:
      'latest-valid-snapshot-in-window; event-time-watermark; not-complete-round-lifetimes',
  };
}
