import type { NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { importDevicePhoto } from '@/server/passport/usb-import';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
export const POST = (request: NextRequest) => guardedPost(request,(settings,instance,token,input) =>
  importDevicePhoto(settings,instance,token,input,request.signal));
