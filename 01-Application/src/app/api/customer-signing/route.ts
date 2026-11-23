import type { NextRequest } from 'next/server';
import { guardedPost,denyGet } from '@/server/processing/http';
import { signingAction } from '@/server/signing/service';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,signingAction);
