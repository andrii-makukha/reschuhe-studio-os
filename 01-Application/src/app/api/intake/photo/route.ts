import type { NextRequest } from 'next/server';
import { denyGet, guardedBody } from '@/server/processing/http';
import { stageIntakePhoto } from '@/server/intake/intake-service';
import { photoBuffer } from '@/server/passport/upload-body';
import { AccessRequestError } from '@/server/staff-access-http/request-guards';
import { uuid } from '@/server/processing/lot-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
async function readIntakePhoto(request: NextRequest) {
  const mime = request.headers.get('content-type')?.toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/octet-stream'].includes(mime ?? '')) throw new AccessRequestError(415);
  const orderId = request.headers.get('x-order-id'), itemId = request.headers.get('x-item-id');
  if (!orderId || !uuid.test(orderId) || !itemId || !uuid.test(itemId)) throw new AccessRequestError();
  return { orderId, itemId };
}
/** F65: a photo of a pair of a draft intake, chosen as a file; it is staged until the intake is accepted. */
export const POST = (request: NextRequest) => guardedBody(request, readIntakePhoto, (settings, instance, token, input) =>
  stageIntakePhoto(settings, instance, token, input, () => photoBuffer(request)));
