import { z } from 'zod';
import { ExplorerCapacityError } from '@/lib/behavior-explorer';
import { getCompatibleHeader } from '@/lib/compat';
import { SHARE_TOKEN_HEADER } from '@/lib/constants';
import { isRelationalOnly } from '@/lib/db';
import { parseRequest } from '@/lib/request';
import {
  badRequest,
  forbidden,
  json,
  payloadTooLarge,
  serviceUnavailable,
  unauthorized,
} from '@/lib/response';
import { canViewWebsiteSectionRows } from '@/permissions';
import {
  BehaviorExplorerCapacityError,
  getBehaviorExplorer,
} from '@/queries/prisma/behavior-explorer';
import { behaviorExplorerSchema } from './schema';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ websiteId: string }> },
) {
  if (getCompatibleHeader(request.headers, 'x-formami-access-key') !== null) return unauthorized();
  const { auth, body, error } = await parseRequest(request, behaviorExplorerSchema);
  if (error) return error();
  const { websiteId } = await params;
  if (!z.uuid().safeParse(websiteId).success) return badRequest();
  // API Key authentication returns before share tokens are parsed. Reject mixed credentials too.
  if (
    !auth.user?.id ||
    auth.shareToken ||
    getCompatibleHeader(request.headers, SHARE_TOKEN_HEADER) !== null ||
    !(await canViewWebsiteSectionRows(auth, websiteId, 'events'))
  )
    return forbidden();

  if (!isRelationalOnly())
    return serviceUnavailable({ code: 'behavior-explorer-postgresql-required' });
  try {
    return json(await getBehaviorExplorer(websiteId, body));
  } catch (error) {
    if (error instanceof ExplorerCapacityError)
      return payloadTooLarge({
        code: 'behavior-explorer-association-capacity',
        message: 'Too many associations. Reduce the window.',
      });
    if (error instanceof BehaviorExplorerCapacityError)
      return payloadTooLarge({
        code: 'behavior-explorer-window-capacity',
        message:
          'More than 20000 selected events before sample and access filters. Reduce the window.',
      });
    return serviceUnavailable({ code: 'behavior-explorer-query-unavailable' });
  }
}
