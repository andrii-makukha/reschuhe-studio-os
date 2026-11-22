import type { NextRequest } from 'next/server';
import { guardedPost, denyGet } from '@/server/processing/http';
import { processingAction } from '@/server/processing/responsibility';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,processingAction,11);
