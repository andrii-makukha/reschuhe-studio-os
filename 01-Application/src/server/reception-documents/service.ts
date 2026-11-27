import 'server-only';
import { createHash } from 'node:crypto';
import type { DocumentEntry, DocumentView, IssuerProfile, PaymentChoice, PaymentSource, ReceptionDocument } from '@/reception-documents/contract';
import type { CommercialSnapshot } from '@/service-pricing/pricing-contract';
import type { AccessLocale, AccessPermission } from '@/staff-access/access-contract';
import type { DataSettings } from '../config/data-settings';
import { accountRow, accountView, one, type Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { renderReceptionDocument } from './pdf';

type Context = { settings: DataSettings; instance: string; token: string };
function authorized<T>(context: Context, permission: AccessPermission, write: boolean, task: (db: Sqlite, actor: string) => T) {
  const {settings, instance, token} = context;
  const connection = write ? openAccessDatabase(settings) : openReadonlyAccessDatabase(settings);
  try {
    const tx = connection.sqlite.transaction(() => {
      const {employeeId} = createStaffAccess(settings, {runtimeInstanceId:instance}).authorizeInTransaction(connection.sqlite, connection.environment.datasetId, token, permission);
      return task(connection.sqlite, employeeId);
    });
    return write ? tx.immediate() : tx.deferred();
  } finally { connection.close(); }
}
function id(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) return fail('INVALID_INPUT');
  return value;
}
function field(value: unknown, length: number, required=false) {
  if (typeof value !== 'string' || value.length > length || /[\p{Cc}\p{Cf}]/u.test(value) || (required && !value.trim())) return fail('INVALID_INPUT');
  return value.trim();
}
function issuer(db: Sqlite) {
  return one<IssuerProfile>(db,'SELECT version,name,address,iban,tax_id taxId FROM document_issuers ORDER BY version DESC LIMIT 1') ?? null;
}
function saveIssuer(db: Sqlite, actor: string, input: Input) {
  keys(input,['action','version','name','address','iban','taxId']);
  const current=issuer(db);
  const name=field(input.name,180,true), address=field(input.address,250,true);
  const iban=field(input.iban,46).replaceAll(' ','').toUpperCase(), taxId=field(input.taxId,60);
  if (iban) {
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return fail('INVALID_INPUT');
    const digits=(iban.slice(4)+iban.slice(0,4)).replace(/[A-Z]/g,l=>String(l.charCodeAt(0)-55));
    if (BigInt(digits)%97n!==1n) return fail('INVALID_INPUT');
  }
  if (current && name===current.name && address===current.address && iban===current.iban && taxId===current.taxId) return current;
  if ((current?.version??0)!==input.version) return fail('CONFLICT');
  db.prepare('INSERT INTO document_issuers VALUES(?,?,?,?,?,?,?)').run((current?.version??0)+1,name,address,iban,taxId,actor,Date.now());
  return issuer(db);
}
function orderData(db: Sqlite, orderId: string) {
  const accepted=one<{id:string; snapshot_json:string}>(db,'SELECT id,snapshot_json FROM commercial_acceptances WHERE order_id=?',orderId);
  if (!accepted) return fail('NOT_READY');
  const snapshot: CommercialSnapshot=JSON.parse(accepted.snapshot_json);
  const customer=accountView(accountRow(db,snapshot.customer.id,snapshot.customer.kind)), a=customer.address;
  const payer=(customer.kind==='B2B' && customer.legalName) || customer.displayName;
  const address=a?[[a.street,a.houseNumber].filter(Boolean).join(' '),a.addressExtra,[a.postalCode,a.city].filter(Boolean).join(' '),a.countryCode].filter((line):line is string=>Boolean(line)):[];
  return {acceptanceId:accepted.id,snapshot,payer,address,fullAddress:Boolean(a?.street && a.postalCode && a.city)};
}
function history(db: Sqlite, orderId: string) {
  const rows=db.prepare<[string],{snapshot:string}>('SELECT snapshot FROM reception_documents WHERE order_id=? ORDER BY version DESC').all(orderId);
  return rows.map(({snapshot}):DocumentEntry=>{
    const {id,number,kind,locale,issuedAt,employee,amountCents,paidCents,dueCents,source,reference,version,payer,address}=JSON.parse(snapshot) as ReceptionDocument;
    return {id,number,kind,locale,issuedAt,employee,amountCents,paidCents,dueCents,source,reference,version,payer,address};
  });
}
interface Command {
  orderId:string; commandId:string; version:number; choice:PaymentChoice; locale:AccessLocale; amount:number; source:PaymentSource|null; reference:string;
}
function parse(input: Input): Command {
  keys(input,['action','orderId','commandId','version','choice','locale','amount','source','reference','confirmed']);
  const {version, choice, locale, amount, source, confirmed}=input;
  if (typeof version!=='number'||!Number.isSafeInteger(version)||version<0 || (locale!=='de' && locale!=='ru')
      || (choice!=='invoice' && choice!=='paid' && choice!=='advance') || typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0) return fail('INVALID_INPUT');
  const reference=field(input.reference,100);
  if(choice==='invoice'? amount!==0 || source!==null || confirmed!==false || Boolean(reference) : (source!=='bank'&&source!=='till') || confirmed!==true || amount===0) return fail('INVALID_INPUT');
  return {orderId:id(input.orderId),commandId:id(input.commandId),version,choice,locale,amount,source:source as PaymentSource|null,reference};
}
function prepare(db: Sqlite, actor: string, cmd: Command, issuedAt: number, hash: string) {
  const replay=one<{actor_id:string;request_hash:string}>(db,'SELECT actor_id,request_hash FROM reception_documents WHERE id=?',cmd.commandId);
  if (replay) {
    if(replay.actor_id!==actor || replay.request_hash!==hash) return fail('CONFLICT');
    return null;
  }
  const {acceptanceId,snapshot,payer,address,fullAddress}=orderData(db,cmd.orderId);
  const previous=history(db,cmd.orderId), head=previous[0], company=issuer(db);
  if (!company) return fail('NOT_READY');
  if ((head?.version??0)!==cmd.version || (head && (cmd.choice==='invoice'||head.dueCents===0))) return fail('CONFLICT');
  const gross=snapshot.calculation.grossCents, outstanding=head?.dueCents??gross, paid=(head?.paidCents??0)+cmd.amount;
  if (cmd.choice==='paid' && cmd.amount!==outstanding || cmd.choice==='advance' && cmd.amount>=outstanding) return fail('INVALID_INPUT');
  if (cmd.reference && previous.some(x=>x.source===cmd.source && x.reference===cmd.reference)) return fail('CONFLICT');
  const invoice=previous.find(p=>p.kind==='invoice');
  const kind=paid<gross && !invoice ? 'invoice' : 'confirmation';
  if(kind==='invoice' && (gross>25000 || snapshot.customer.kind==='B2B') && (!fullAddress || !company.taxId)) return fail('INVALID_TARGET');
  const version=cmd.version+1, number=(kind==='invoice'?'RE-':'AB-')+snapshot.orderNumber.replace(/^RS-/,'')+(kind==='confirmation'?'-'+version:'');
  const document: ReceptionDocument={
    id:cmd.commandId,number,kind,locale:cmd.locale,issuedAt,employee:one<{name:string}>(db,'SELECT display_name name FROM employee_accounts WHERE id=?',actor)!.name,
    amountCents:cmd.amount,paidCents:paid,dueCents:gross-paid,source:cmd.source,reference:cmd.reference,version,
    orderNumber:snapshot.orderNumber,payer,customerNumber:snapshot.customer.number,address,issuer:company,invoiceNumber:invoice?.number??null,
    lines:snapshot.lines.map(line=>({name:cmd.locale==='de'?line.nameDe:line.nameRu,quantity:line.quantity,grossCents:line.grossCents})),
    netCents:snapshot.calculation.netCents,grossCents:gross,taxes:snapshot.calculation.taxGroups,
  };
  return {acceptanceId,document};
}
async function issue(context: Context, input: Input) {
  const cmd=parse(input), at=Date.now(), hash=createHash('sha256').update(JSON.stringify(cmd)).digest('hex');
  const permission=cmd.choice==='invoice'?'documents:issue':'payments:confirm';
  const prepared=authorized(context,permission,false,(db,actor)=>prepare(db,actor,cmd,at,hash));
  if(prepared) {
    const bytes=await renderReceptionDocument(prepared.document);
    authorized(context,permission,true,(db,actor)=>{
      const checked=prepare(db,actor,cmd,at,hash);
      if(!checked) return;
      if(JSON.stringify(checked)!==JSON.stringify(prepared)) return fail('CONFLICT');
      const d=checked.document;
      db.prepare('INSERT INTO reception_documents(id,order_id,acceptance_id,version,number,kind,locale,actor_id,issued_at,request_hash,amount_cents,paid_cents,due_cents,snapshot,pdf) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(d.id,cmd.orderId,checked.acceptanceId,d.version,d.number,d.kind,d.locale,actor,at,hash,d.amountCents,d.paidCents,d.dueCents,JSON.stringify(d),bytes);
    });
  }
  return {id:cmd.commandId};
}
export function receptionDocuments(settings:DataSettings, instance:string, token:string, input:Input) {
  const context={settings,instance,token};
  if (input.action==='issue') return issue(context,input);
  if (input.action==='issuer' || input.action==='save-issuer') {
    const write=input.action==='save-issuer';
    return authorized(context,'workspace:finance',write,(db,actor)=>{if(write)return saveIssuer(db,actor,input);keys(input,['action']);return issuer(db);});
  }
  keys(input,['action','orderId']);
  if(input.action!=='view') return fail('INVALID_INPUT');
  const orderId=id(input.orderId);
  return authorized(context,'documents:issue',false,(db):DocumentView=>{
    const {snapshot,payer,address}=orderData(db,orderId);
    return {grossCents:snapshot.calculation.grossCents, payer,address, issuer:issuer(db),history:history(db,orderId)};
  });
}
export function downloadReceptionDocument(settings:DataSettings,instance:string,token:string,input:Input) {
  keys(input,['orderId','id']);
  const orderId=id(input.orderId), documentId=id(input.id);
  return authorized({settings,instance,token},'documents:issue',false,db=>{
    const row=db.prepare<[string,string],{number:string;pdf:Buffer}>('SELECT number,pdf FROM reception_documents WHERE order_id=? AND id=?').get(orderId,documentId);
    return row??fail('INVALID_TARGET');
  });
}
