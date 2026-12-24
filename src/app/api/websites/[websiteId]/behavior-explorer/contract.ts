import { z } from 'zod';
import { defineOperation } from '@/openapi/operation';
import { apiErrorSchema, jsonResponse } from '@/openapi/schemas';
import { websiteIdPathSchema } from '../../response-schema';
import { behaviorExplorerSchema } from './schema';

const count = z.number().int().nonnegative();
const dimensions = z.array(z.string().nullable());
const metric = z.number().nullable();
const group = z.object({
  dimensions,
  count,
  visits: count,
  repeatVisits: count,
  steps: z.array(count),
  distribution: z.array(count),
  durationCount: count,
  durationMean: metric,
});
const result = z.object({
  total: group,
  groups: z.array(group),
  groupCount: count,
  details: z.array(
    z.object({
      index: count,
      dimensions,
      numerator: metric,
      denominator: metric,
      duration: metric,
      snapshots: count,
    }),
  ),
  quality: z.object({
    rows: count,
    unmarked: count,
    unknownAccess: count,
    missingKeys: count,
    conflicts: count,
    limited: z.boolean(),
  }),
});

export const operations = [
  defineOperation({
    method: 'post',
    path: '/api/websites/{websiteId}/behavior-explorer',
    audience: 'internal',
    auth: 'bearer',
    operation: {
      operationId: 'exploreWebsiteBehavior',
      summary: 'Analyze latest object snapshots or ordered visit funnels',
      description:
        'Read-only PostgreSQL analysis with website event row permission. Half-open millisecond interval up to 366 days. At most 20,000 selected events before access and sample filters. Up to 100 groups and 100 object examples. No raw identifiers in object examples.',
      tags: ['Websites'],
      requestParams: { path: websiteIdPathSchema },
      requestBody: {
        required: true,
        content: { 'application/json': { schema: behaviorExplorerSchema } },
      },
      responses: {
        '200': jsonResponse(result),
        '400': jsonResponse(apiErrorSchema),
        '401': jsonResponse(apiErrorSchema),
        '403': jsonResponse(apiErrorSchema),
        '413': jsonResponse(apiErrorSchema),
        '503': jsonResponse(apiErrorSchema),
      },
    },
  }),
] as const;
