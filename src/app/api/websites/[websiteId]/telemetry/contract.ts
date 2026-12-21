import { defineOperation } from '@/openapi/operation';
import { apiErrorSchema, jsonResponse } from '@/openapi/schemas';
import { websiteIdPathSchema } from '../../response-schema';
import { telemetryQuerySchema, telemetryResponseSchema } from './schema';
export const operations = [
  defineOperation({
    method: 'get',
    path: '/api/websites/{websiteId}/telemetry',
    audience: 'public',
    auth: 'bearer',
    operation: {
      operationId: 'getWebsiteTelemetry',
      summary: 'Get deduplicated page, interaction and game telemetry',
      description:
        'PostgreSQL only. Website events row permission required; share tokens and collector keys rejected. Half-open event-time window up to 366 days; latest valid cumulative snapshots in window, not complete round lifetimes. Explicit synthetic=false by default. Maximum 20000 raw telemetry events; 413 requires narrower windows and cross-window deduplication. Repeat snapshotAt for pagination; event-time watermark is not a transaction snapshot. Totals cover all matching deduplicated rows and must be counted once.',
      tags: ['Websites'],
      requestParams: { path: websiteIdPathSchema, query: telemetryQuerySchema },
      responses: {
        '200': jsonResponse(telemetryResponseSchema),
        '400': jsonResponse(apiErrorSchema),
        '401': jsonResponse(apiErrorSchema),
        '403': jsonResponse(apiErrorSchema),
        '413': jsonResponse(apiErrorSchema),
        '503': jsonResponse(apiErrorSchema),
      },
    },
  }),
] as const;
