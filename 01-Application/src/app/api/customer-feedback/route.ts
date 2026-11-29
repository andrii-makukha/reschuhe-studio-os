import type { NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { customerFeedback } from '@/server/feedback/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
export const POST = (request: NextRequest) => guardedPost(request, customerFeedback);
