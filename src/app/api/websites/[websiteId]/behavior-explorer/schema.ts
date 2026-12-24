import { z } from 'zod';
import { explorerConfigSchema } from '@/lib/behavior-explorer';

const timestamp = z.number().int().nonnegative().max(8640000000000000);

export const behaviorExplorerSchema = z
  .strictObject({
    startAt: timestamp,
    endAt: timestamp,
    accessType: z.enum(['all', 'manual', 'automated', 'unknown']),
    sample: z.enum(['natural', 'marked', 'all']),
    config: explorerConfigSchema,
  })
  .refine(({ startAt, endAt }) => endAt > startAt && endAt - startAt <= 366 * 86400000, {
    path: ['endAt'],
    message: 'Expected a positive window of at most 366 days',
  });

export type BehaviorExplorerRequest = z.infer<typeof behaviorExplorerSchema>;
