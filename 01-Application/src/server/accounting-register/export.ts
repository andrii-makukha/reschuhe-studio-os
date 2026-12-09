import 'server-only';
import { Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import type { AccountingRegister, RegisterRow } from '@/accounting-register/contract';
import { registerScope } from '@/accounting-register/scope';
import { registerText } from '@/accounting-register/text';
import { berlinDate } from '@/shifts/berlin-calendar';
import type { AccessLocale } from '@/staff-access/access-contract';

// Text is quoted for CSV and kept literal by spreadsheet applications. Monetary cells stay numeric.
function csvText(input: string) {
  const safe = /^\s*[=+@-]/u.test(input) ? "'" + input : input;
  return '"' + safe.replaceAll('"', '""') + '"';
}
function euro(cents: number) {
  return (cents < 0 ? '-' : '') + Math.trunc(Math.abs(cents) / 100) + ',' + String(Math.abs(cents) % 100).padStart(2, '0');
}
function csv(lines: string[][]) {
  return Buffer.from('\uFEFF' + lines.map(line => line.join(';')).join('\r\n') + '\r\n', 'utf8');
}

export function registerCsv(register: AccountingRegister, locale: AccessLocale) {
  const m = registerText[locale];
  const headers = [m.date, m.number, m.kind, m.order, m.payer, m.invoiceRef, m.previous, m.language,
    ...[m.printed, m.effect].flatMap(label => [m.net, m.vat, m.gross].map(part => label + ' · ' + part + ' (EUR)')),
    m.payment + ' (EUR)', m.source, m.customerKind];
  const rows = register.rows.map(row => [
    ...[berlinDate(row.issuedAt), row.number, m[row.kind], row.orderNumber, row.payer, row.invoiceNumber ?? '',
      row.previousNumber ?? '', row.locale.toUpperCase()].map(csvText),
    ...[row.printed.net, row.printed.vat, row.printed.gross, row.effect.net, row.effect.vat, row.effect.gross, row.received].map(euro),
    csvText(row.source ? m[row.source] : ''), csvText(m[row.customerKind]),
  ]);
  return csv([headers.map(csvText), ...rows]);
}

export function registerZip(register: AccountingRegister, locale: AccessLocale, loadPdf: (row: RegisterRow) => Buffer) {
  const zip = new ZipFile();
  const output = zip.outputStream;
  if (!(output instanceof Readable)) throw new Error('ZIP stream unavailable');
  zip.on('error', (error: Error) => output.destroy(error));
  const m = registerText[locale], { totals } = register;
  const options = { mtime: new Date(register.until + 'T12:00:00Z'), mode: 0o100600 };
  zip.addBuffer(registerCsv(register, locale), 'Register.csv', options);
  const totalCsv = csv([
    [m.from, m.until, m.count, ...[m.net, m.vat, m.billed, m.received].map(label => label + ' (EUR)'), m.scope].map(csvText),
    [register.from, register.until, String(register.rows.length), ...[totals.net, totals.vat, totals.gross, totals.received].map(euro),
      csvText(registerScope(register.channels, locale))],
  ]);
  zip.addBuffer(totalCsv, 'Summen.csv', options);
  for (const row of register.rows) {
    zip.addReadStreamLazy('PDF/' + row.number + '.pdf', { ...options, mtime: new Date(row.issuedAt), compress: false }, callback => {
      try {
        if (output.destroyed) throw new Error('Download closed');
        callback(null, Readable.from(loadPdf(row)));
      } catch (error) { callback(error, Readable.from([])); }
    });
  }
  zip.end();
  return Readable.toWeb(output) as ReadableStream<Uint8Array>;
}
