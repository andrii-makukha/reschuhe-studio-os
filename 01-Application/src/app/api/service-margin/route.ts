import type { NextRequest } from 'next/server';
import { readServiceMargins } from '@/server/costing/service-margins';
import { readServiceReturns } from '@/server/costing/service-returns';
import { denyGet, guardedPost } from '@/server/processing/http';
import { withDocumentAccess } from '@/server/reception-documents/document-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;

export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) =>
  withDocumentAccess({ settings, instance, token }, 'workspace:finance', false, db =>
    input.action === 'returns' ? readServiceReturns(db, input) : readServiceMargins(db, input))
);
