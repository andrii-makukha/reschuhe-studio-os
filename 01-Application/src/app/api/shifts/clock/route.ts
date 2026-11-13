import type { NextRequest } from 'next/server';
import { guardedPost, denyGet } from '@/server/processing/http';
import { shiftAction } from '@/server/shifts/service';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,shiftAction);
