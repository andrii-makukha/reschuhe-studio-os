import { NextResponse, type NextRequest } from 'next/server';
import { registerCsv, registerZip } from '@/server/accounting-register/export';
import { periodBounds, readRegister } from '@/server/accounting-register/register';
import { denyGet, guardedPost } from '@/server/processing/http';
import { fail, keys } from '@/server/processing/lot-request';
import { withDocumentAccess } from '@/server/reception-documents/document-access';
import { registerChannels } from '@/server/settings/settings-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = denyGet;
export const POST = (request: NextRequest) => guardedPost(request, (settings, instance, token, input) => {
  const context = { settings, instance, token };
  const register = withDocumentAccess(context, 'workspace:invoices', false, db => {
    keys(input, input.action === 'view' ? ['action','from','until'] : ['action','from','until','version','locale']);
    return readRegister(db, periodBounds(input.from, input.until), registerChannels(db));
  });
  if (input.action === 'view') return register;
  const { action, locale } = input;
  if ((action !== 'csv' && action !== 'zip') || (locale !== 'de' && locale !== 'ru') || typeof input.version !== 'string') return fail('INVALID_INPUT');
  if (input.version !== register.version) return fail('CONFLICT');
  const file = action === 'csv' ? new Uint8Array(registerCsv(register, locale)) : registerZip(register, locale, row =>
    withDocumentAccess(context, 'workspace:invoices', false, db => {
      const sql = row.kind === 'correction' ? 'SELECT pdf FROM invoice_corrections WHERE id=?' : 'SELECT pdf FROM reception_documents WHERE id=?';
      const document = db.prepare<[string], { pdf: Buffer }>(sql).get(row.id);
      return document?.pdf ?? fail('NOT_AVAILABLE');
    }));
  const filename = 'ReSchuhe-Register_' + register.from + '_' + register.until + '_' + locale + '.' + action;
  return new NextResponse(file, { headers: {
    'Content-Type': action === 'zip' ? 'application/zip' : 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="' + filename + '"',
    'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff',
  } });
});
