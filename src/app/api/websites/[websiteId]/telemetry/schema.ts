import { z } from 'zod';

const timestamp = z.coerce.number().int().nonnegative().max(8640000000000000);
export const telemetryQuerySchema = z
  .strictObject({
    startAt: timestamp,
    endAt: timestamp,
    accessType: z.enum(['manual', 'automated', 'unknown']).optional(),
    synthetic: z
      .enum(['true', 'false'])
      .default('false')
      .transform(v => v === 'true'),
    runId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).max(20000).default(0),
    snapshotAt: timestamp.optional(),
  })
  .refine(
    v => v.endAt > v.startAt && v.endAt - v.startAt <= 366 * 86400000 && (!v.runId || v.synthetic),
  );
export const telemetryResponseSchema = z.object({
  data: z.array(
    z.object({
      eventId: z.string(),
      eventName: z.string(),
      createdAt: z.string(),
      properties: z.record(z.string(), z.unknown()),
      attribution: z.record(z.string(), z.unknown()),
      roundCounts: z
        .object({
          pageId: z.string(),
          rounds: z.number(),
          completedViews: z.number(),
          completedFullGraphs: z.number(),
        })
        .nullable(),
      progressPct: z.number().optional(),
    }),
  ),
  behavior: z.object({
    visits: z.number(),
    suspiciousVisits: z.number(),
    tiers: z.object({
      brief: z.number(),
      exploring: z.number(),
      engaged: z.number(),
      highIntent: z.number(),
    }),
    sources: z.array(
      z.object({
        channel: z.string(),
        domain: z.string(),
        source: z.string(),
        medium: z.string(),
        visits: z.number(),
        engagedVisits: z.number(),
        readVisits: z.number(),
        gameVisits: z.number(),
        fullClearVisits: z.number(),
        contactVisits: z.number(),
        suspiciousVisits: z.number(),
      }),
    ),
    funnels: z.array(
      z.object({
        name: z.string(),
        steps: z.array(
          z.object({
            step: z.string(),
            visits: z.number(),
            lost: z.number(),
            lostWithSignal: z.number(),
          }),
        ),
      }),
    ),
    signals: z.array(
      z.object({ kind: z.string(), feature: z.string(), events: z.number(), visits: z.number() }),
    ),
  }),
  totals: z.record(z.string(), z.number()),
  pagination: z.object({
    accessType: z.enum(['manual', 'automated', 'unknown']).optional(),
    synthetic: z.boolean(),
    runId: z.string().optional(),
    limit: z.number(),
    offset: z.number(),
    snapshotAt: z.number(),
    totalGroups: z.number(),
    nextOffset: z.number().nullable(),
  }),
  diagnostics: z.object({
    rawEvents: z.number(),
    invalidEvents: z.number(),
    maxEvents: z.number(),
  }),
  semantics: z.string(),
});
