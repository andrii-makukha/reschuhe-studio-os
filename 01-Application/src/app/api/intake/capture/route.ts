import type { NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { stageIntakePhoto } from '@/server/intake/intake-service';
import { captureIntakeOriginal } from '@/server/passport/usb-import';
import { InvalidPhoto } from '@/server/passport/photo-image';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
/** F65: the studio camera window (Continuity Camera) for a pair of a draft intake. */
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) => {
  const { locale, label } = input;
  if ((locale !== 'de' && locale !== 'ru') || typeof label !== 'string' || label.length > 120 || /[\p{Cc}\p{Cs}]/u.test(label)) throw new InvalidPhoto();
  return stageIntakePhoto(settings, instance, token, input, () => captureIntakeOriginal(locale, label, request.signal));
}, 6);
