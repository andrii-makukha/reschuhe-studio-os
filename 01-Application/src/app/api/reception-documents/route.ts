import type { NextRequest } from 'next/server';
import { guardedPost, denyGet } from '@/server/processing/http';
import { receptionDocuments } from '@/server/reception-documents/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const GET=denyGet;
export const POST=(request:NextRequest)=>guardedPost(request,receptionDocuments,10);
