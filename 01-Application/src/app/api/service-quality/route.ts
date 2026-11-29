import type { NextRequest } from 'next/server';
import { denyGet, guardedPost } from '@/server/processing/http';
import { withDocumentAccess } from '@/server/reception-documents/document-access';
import { readQualityReport, readQualitySource } from '@/server/service-quality/service-quality';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) =>
  withDocumentAccess({ settings, instance, token }, 'workspace:reports', false, db =>
    input.action === 'source' ? readQualitySource(db, input) : readQualityReport(db, input))
);
