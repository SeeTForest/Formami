import { z } from 'zod';
import { isRelationalOnly } from '@/lib/db';
import { parseRequest } from '@/lib/request';
import { badRequest, forbidden, json, serviceUnavailable, unauthorized } from '@/lib/response';
import { TelemetryCapacityError } from '@/lib/telemetry-summary';
import { canViewWebsiteSectionRows } from '@/permissions';
import { getTelemetry } from '@/queries/prisma/telemetry';
import { telemetryQuerySchema } from './schema';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ websiteId: string }> },
) {
  if (request.headers.has('x-formami-access-key')) return unauthorized();
  const { auth, query, error } = await parseRequest(request, telemetryQuerySchema);
  if (error) return error();
  const { websiteId } = await params;
  if (!z.uuid().safeParse(websiteId).success) return badRequest();
  if (
    !auth.user ||
    auth.shareToken ||
    !(await canViewWebsiteSectionRows(auth, websiteId, 'events'))
  )
    return forbidden();
  if (!isRelationalOnly()) return serviceUnavailable({ code: 'telemetry-postgresql-required' });
  try {
    return json(await getTelemetry(websiteId, query));
  } catch (error) {
    if (error instanceof TelemetryCapacityError)
      return Response.json(
        {
          error: {
            code: 'telemetry-window-capacity',
            status: 413,
            message:
              'Window exceeds 20000 telemetry events. Reduce the window; do not sum deduplicated windows without cross-window reconciliation.',
          },
        },
        { status: 413 },
      );
    return serviceUnavailable({ code: 'telemetry-query-unavailable' });
  }
}
