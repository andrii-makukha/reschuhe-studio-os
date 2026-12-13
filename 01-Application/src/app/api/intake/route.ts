import type { NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { intakeAction } from '@/server/intake/intake-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
/** S11 / F65: the one-screen intake; every action authorizes inside its own transaction. */
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) => intakeAction(settings, instance, token, input), 12);
