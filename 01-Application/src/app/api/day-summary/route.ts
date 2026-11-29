import type { NextRequest } from 'next/server';
import { readDaySummary } from '@/server/day-summary/read-summary';
import { denyGet, guardedPost } from '@/server/processing/http';
import { fail, keys } from '@/server/processing/lot-request';
import { withDocumentAccess } from '@/server/reception-documents/document-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;

export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) =>
  withDocumentAccess({ settings, instance, token }, 'workspace:reports', false, db => {
    keys(input, ['action']);
    if (input.action !== 'view') return fail('INVALID_INPUT');
    return readDaySummary(db);
  })
);
