import { NextResponse, type NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { intakePhotoThumb } from '@/server/intake/intake-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) =>
  new NextResponse(new Uint8Array(intakePhotoThumb(settings, instance, token, input)), { headers: {
    'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Cross-Origin-Resource-Policy': 'same-origin',
  } }));
