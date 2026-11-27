import {randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';
import {expect,it} from 'vitest';
import {listInvoices} from '../../src/server/invoice-archive/archive';
import {invoiceArchiveSchema} from '../../src/server/invoice-archive/schema';
import {receptionDocumentSchema} from '../../src/server/reception-documents/schema';

it('lists invoices across orders, pages past a tied timestamp and respects the full Berlin clock-change day',()=>{
  const db=new Database(':memory:');
  try{
    db.exec(`CREATE TABLE application_metadata(singleton INTEGER PRIMARY KEY,schema_version INTEGER);
      CREATE TABLE orders(id TEXT PRIMARY KEY);CREATE TABLE commercial_acceptances(id TEXT PRIMARY KEY);
      CREATE TABLE employee_accounts(id TEXT PRIMARY KEY);INSERT INTO employee_accounts VALUES('employee');`);
    db.exec(receptionDocumentSchema);db.exec(invoiceArchiveSchema);
    const insert=db.prepare('INSERT INTO reception_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const day='2026-10-25',sameTime=Date.parse(day+'T10:00:00Z'),ids:string[]=[];
    function issue(at:number,kind='invoice'){
      const id=randomUUID(),number='RE-'+id,orderId=randomUUID();
      db.prepare('INSERT INTO orders VALUES(?)').run(orderId);db.prepare('INSERT INTO commercial_acceptances VALUES(?)').run(orderId);
      const snapshot=JSON.stringify({orderNumber:'RS-'+orderId,customerNumber:'K-'+id,payer:'Müller · Ёлка',grossCents:2698});
      insert.run(id,orderId,orderId,1,number,kind,'de','employee',at,'test',0,0,2698,snapshot,Buffer.from('fixture'));
      return id;
    }
    for(let i=0;i<27;i++)ids.push(issue(sameTime));
    issue(sameTime,'confirmation');issue(Date.parse('2026-10-24T21:59:59Z'));issue(Date.parse('2026-10-25T23:00:00Z'));
    const query={action:'list',from:day,until:day,query:'ёлКА',correctedOnly:false,beforeTime:null,beforeId:null};
    const first=listInvoices(db,query);expect(first.entries).toHaveLength(25);expect(first.more).toBe(true);
    const tail=first.entries.at(-1)!;
    const second=listInvoices(db,{...query,beforeTime:tail.issuedAt,beforeId:tail.id});expect(second.more).toBe(false);
    expect([...first.entries,...second.entries].map(row=>row.id).sort()).toEqual(ids.sort());
    expect(listInvoices(db,{...query,correctedOnly:true}).entries).toEqual([]);
    expect(()=>listInvoices(db,{...query,from:'2026-02-30'})).toThrow('INVALID_INPUT');
  }finally{db.close();}
});
