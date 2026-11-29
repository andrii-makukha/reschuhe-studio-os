import type { NextRequest } from 'next/server';
import type { SystemHealthReport } from '@/reports/system-health-contract';
import { denyGet, guardedPost } from '@/server/processing/http';
import { fail, keys } from '@/server/processing/lot-request';
import { withDocumentAccess } from '@/server/reception-documents/document-access';
import { readMailHealth } from '@/server/system-health/mail-health';
import { readSystemStorage } from '@/server/system-health/storage-health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) =>
  withDocumentAccess({settings, instance, token}, 'workspace:reports', false, (db, _actor, datasetId): SystemHealthReport => {
    keys(input, ['action']);
    if (input.action !== 'summary') return fail('INVALID_INPUT');
    const checkedAt = Date.now();
    return {checkedAt, ...readSystemStorage(settings, datasetId, checkedAt), mail: readMailHealth(db, instance)};
  })
);
