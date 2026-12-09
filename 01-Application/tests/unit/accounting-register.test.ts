import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readRegister, periodBounds } from '../../src/server/accounting-register/register';
import { registerCsv } from '../../src/server/accounting-register/export';
import { receptionDocumentSchema } from '../../src/server/reception-documents/schema';
import { invoiceArchiveSchema } from '../../src/server/invoice-archive/schema';

function fixture() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE application_metadata(singleton INTEGER PRIMARY KEY,schema_version INTEGER);
    CREATE TABLE orders(id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'B2C'); CREATE TABLE commercial_acceptances(id TEXT PRIMARY KEY);
    CREATE TABLE employee_accounts(id TEXT PRIMARY KEY); INSERT INTO employee_accounts VALUES('employee');`);
  db.exec(receptionDocumentSchema); db.exec(invoiceArchiveSchema);
  function document(kind: 'invoice' | 'confirmation', at: string, net: number, gross: number, received: number, payer = 'Muster', customer: 'B2C' | 'B2B' = 'B2C') {
    const id = randomUUID();
    db.prepare('INSERT INTO orders VALUES(?,?)').run(id, customer);
    db.prepare('INSERT INTO commercial_acceptances VALUES(?)').run(id);
    const snapshot = { orderNumber: 'RS-' + id, payer, netCents: net, grossCents: gross, source: received ? 'bank' : null, invoiceNumber: null };
    db.prepare('INSERT INTO reception_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id,id,id,1,(kind === 'invoice' ? 'RE-' : 'AB-') + id,kind,'de','employee',Date.parse(at),'test',received,received,gross-received,JSON.stringify(snapshot),Buffer.from('pdf'));
    return id;
  }
  function correct(id: string, revision: number, previousId: string | null, at: string, net: number, gross: number) {
    const key = randomUUID();
    db.prepare('INSERT INTO invoice_corrections VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(
      key,id,revision,previousId,'RK-'+key,'de','employee',Date.parse(at),'test','test',
      JSON.stringify({paidCents:1000,billing: {payer:'Test', netCents:net, grossCents:gross}}),Buffer.from('pdf'));
    return key;
  }
  return { db, document, correct, read: (from: string, until = from, channels?: readonly ('B2C' | 'B2B')[]) => readRegister(db, periodBounds(from, until), channels) };
}

describe('Accounting period register', () => {
  it('F62 keeps organisations and their corrections out of the studio register and marks the scope', () => {
    const f = fixture();
    try {
      const own = f.document('invoice', '2026-12-01T10:00:00Z', 2267, 2698, 0, 'Privat');
      const club = f.document('invoice', '2026-12-01T11:00:00Z', 8403, 10000, 0, 'TEST Verein', 'B2B');
      f.correct(club, 1, null, '2026-12-02T10:00:00Z', 4202, 5000);
      f.document('confirmation', '2026-12-02T11:00:00Z', 8403, 10000, 10000, 'TEST Verein', 'B2B');
      const studio = f.read('2026-12-01', '2026-12-02');
      expect(studio.channels).toEqual(['B2C']);
      expect(studio.rows.map(r => [r.id, r.customerKind])).toEqual([[own, 'B2C']]);
      expect(studio.totals).toEqual({ net: 2267, vat: 431, gross: 2698, received: 0 });
      const csv = registerCsv(studio, 'ru').toString('utf8').trimEnd().split('\r\n');
      expect(csv[0]!.endsWith('"Тип клиента"')).toBe(true);
      expect(csv[1]!.endsWith('"Частный клиент"')).toBe(true);
      // Widening the channel list later includes organisations without any other change, and the export version differs.
      const all = f.read('2026-12-01', '2026-12-02', ['B2C', 'B2B']);
      expect(all.rows.map(r => [r.kind, r.customerKind])).toEqual([['invoice', 'B2C'], ['invoice', 'B2B'], ['correction', 'B2B'], ['confirmation', 'B2B']]);
      expect(all.totals).toEqual({ net: 2267 + 4202, vat: 431 + 798, gross: 2698 + 5000, received: 10000 });
      expect(all.version).not.toBe(studio.version);
    } finally { f.db.close(); }
  });
  it('posts each revision against its own predecessor even when it is outside the reporting period', () => {
    const f = fixture();
    try {
      const id = f.document('invoice', '2026-10-24T21:59:59.999Z', 2267, 2698, 1000);
      const price = f.correct(id, 1, null, '2026-10-24T22:00:00Z', 2099, 2498);
      const address = f.correct(id, 2, price, '2026-10-25T01:30:00Z', 2099, 2498);
      f.correct(id, 3, address, '2026-10-25T22:59:59.999Z', 2183, 2598);
      const previous = f.read('2026-10-24');
      const day = f.read('2026-10-25');
      expect(previous.totals).toEqual({net:2267,vat:431,gross:2698,received:1000});
      expect(day.rows.map(r => [r.printed.gross,r.effect.gross,r.received])).toEqual([[2498,-200,0],[2498,0,0],[2598,100,0]]);
      expect(day.totals).toEqual({net:-84,vat:-16,gross:-100,received:0});
      f.document('confirmation', '2026-10-25T23:00:00Z', 2183, 2598, 2598);
      expect(f.read('2026-10-25')).toEqual(day);
      expect(f.read('2026-10-26').totals).toEqual({net:0,vat:0,gross:0,received:2598});
      expect(f.read('2026-10-24','2026-10-25').totals).toEqual({net:2183,vat:415,gross:2598,received:1000});
    } finally { f.db.close(); }
  });
  it('exports every issued document, treats spreadsheet text literally and keeps row amounts additive', () => {
    const f = fixture();
    try {
      for (let i = 0; i < 31; i++) f.document('invoice','2026-03-29T10:00:00Z', 100, 119, 0, '=Alice; "Test"');
      const result = f.read('2026-03-29');
      expect(result.totals).toEqual({net:3100,vat:589,gross:3689,received:0});
      const lines = registerCsv(result, 'de').toString('utf8').trimEnd().split('\r\n');
      expect(lines.length).toBe(32); expect(lines[0]).toContain('Belegnummer');
      expect(lines[1]).toContain(`"'=Alice; ""Test"""`);
      expect(lines[1]).toContain('1,00;0,19;1,19;1,00;0,19;1,19;0,00');
      expect(f.read('2026-03-30').rows).toEqual([]);
    } finally { f.db.close(); }
  });
  it('rejects missing, impossible and reversed local dates and respects both Berlin clock changes', () => {
    for (const [from, until] of [['','2026-01-01'],['2026-02-30','2026-03-01'],['2026-08-03','2026-08-02'],[null,42]]) {
      expect(() => periodBounds(from, until)).toThrow('INVALID_INPUT');
    }
    for (const [date, hours] of [['2026-03-29',23],['2026-10-25',25]] as const) {
      const day = periodBounds(date,date); expect(day.end-day.start).toBe(hours*3600_000);
    }
  });
});
