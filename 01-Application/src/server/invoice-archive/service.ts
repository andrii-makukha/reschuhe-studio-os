import 'server-only';
import {createHash} from 'node:crypto';
import type {CorrectionSnapshot} from '@/invoice-archive/contract';
import type {AccessLocale} from '@/staff-access/access-contract';
import type {DataSettings} from '../config/data-settings';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {fail,keys,type Input} from '../processing/lot-request';
import {documentField,documentId,withDocumentAccess,type DocumentContext} from '../reception-documents/document-access';
import {renderReceptionDocument} from '../reception-documents/pdf';
import {listInvoices} from './archive';
import {correctBilling} from './correct-billing';
import {invoiceState} from './invoice-state';

function counter(value:unknown) {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)return fail('INVALID_INPUT');
  return value;
}
function correctionInput(input:Input) {
  keys(input,['action','invoiceId','commandId','revision','paymentVersion','locale','reason','payer','address','lineId','lineCents']);
  const {locale,address}=input;
  if((locale!=='de'&&locale!=='ru')||typeof address!=='string'||address.length>1400)return fail('INVALID_INPUT');
  const lines=address.split(/\r?\n/u).map(s=>documentField(s,250)).filter(Boolean);
  if(lines.length>6)return fail('INVALID_INPUT');
  return {invoiceId:documentId(input.invoiceId),commandId:documentId(input.commandId),revision:counter(input.revision),paymentVersion:counter(input.paymentVersion),
    locale:locale as AccessLocale,reason:documentField(input.reason,300,true),payer:documentField(input.payer,180,true),address:lines,
    lineId:input.lineId===null?null:documentId(input.lineId),lineCents:input.lineCents===null?null:counter(input.lineCents)};
}
function prepare(db:Sqlite,actor:string,cmd:ReturnType<typeof correctionInput>,at:number,hash:string) {
  const existing=one<{actor_id:string;request_hash:string}>(db,'SELECT actor_id,request_hash FROM invoice_corrections WHERE id=?',cmd.commandId);
  if(existing){if(existing.actor_id!==actor||existing.request_hash!==hash)return fail('CONFLICT');return null;}
  const state=invoiceState(db,cmd.invoiceId,null),base=state.original,previous=state.corrections[0];
  if(cmd.revision!==(previous?.revision??0)||cmd.paymentVersion!==state.paymentVersion)return fail('CONFLICT');
  const {billing,changes}=correctBilling(state.billing,cmd.payer,cmd.address,cmd.lineId,cmd.lineCents);
  if((billing.grossCents>25000 && (!base.issuer.taxId || billing.address.length<2)) || state.billing.address.length>0 && !billing.address.length)return fail('INVALID_TARGET');
  const revision=cmd.revision+1;
  const snapshot:CorrectionSnapshot={id:cmd.commandId,number:'RK-'+base.number.replace(/^RE-/,'')+'-'+String(revision).padStart(2,'0'),
    issuedAt:at,employee:one<{name:string}>(db,'SELECT display_name name FROM employee_accounts WHERE id=?',actor)!.name,
    locale:cmd.locale,revision,reason:cmd.reason,grossCents:billing.grossCents,previousNumber:previous?.number??null,billing,changes,paidCents:state.paidCents};
  return {base,snapshot,previousId:previous?.id??null};
}
async function correct(context:DocumentContext,input:Input) {
  const cmd=correctionInput(input),at=Date.now(),hash=createHash('sha256').update(JSON.stringify(cmd)).digest('hex');
  const prepared=withDocumentAccess(context,'invoices:correct',false,(db,actor)=>{
    const data=prepare(db,actor,cmd,at,hash);
    return data&&{...data,originalPdf:one<{pdf:Buffer}>(db,'SELECT pdf FROM reception_documents WHERE id=?',cmd.invoiceId)!.pdf};
  });
  if(prepared) {
    const {base,snapshot:s,originalPdf}=prepared,b=s.billing;
    const bytes=await renderReceptionDocument({...base,id:s.id,number:s.number,issuedAt:at,employee:s.employee,locale:s.locale,payer:b.payer,address:b.address,
      paidCents:s.paidCents,dueCents:Math.max(0,b.grossCents-s.paidCents),amountCents:0,source:null,reference:'',invoiceNumber:null,
      lines:b.lines.map(l=>({quantity:l.quantity,grossCents:l.grossCents,name:s.locale==='de'?l.nameDe:l.nameRu})),netCents:b.netCents,grossCents:b.grossCents,taxes:b.taxes},
      {snapshot:s,originalNumber:base.number,originalDate:base.issuedAt,originalPdf});
    withDocumentAccess(context,'invoices:correct',true,(db,actor)=>{
      const checked=prepare(db,actor,cmd,at,hash);
      if(!checked)return;
      if(JSON.stringify(checked.snapshot)!==JSON.stringify(s))return fail('CONFLICT');
      db.prepare('INSERT INTO invoice_corrections(id,invoice_id,revision,previous_id,number,locale,actor_id,issued_at,reason,request_hash,snapshot,pdf) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(s.id,base.id,s.revision,checked.previousId,s.number,s.locale,actor,at,s.reason,hash,JSON.stringify(s),bytes);
    });
  }
  return {id:cmd.commandId};
}
export function invoiceArchive(settings:DataSettings,instance:string,token:string,input:Input){
  const context={settings,instance,token};
  if(input.action==='list')return withDocumentAccess(context,'workspace:invoices',false,db=>listInvoices(db,input));
  if(input.action==='correct')return correct(context,input);
  keys(input,['action','invoiceId','orderId']);
  if(input.action!=='detail')return fail('INVALID_INPUT');
  const invoiceId=documentId(input.invoiceId),orderId=input.orderId===undefined?null:documentId(input.orderId);
  return withDocumentAccess(context,orderId?'documents:issue':'workspace:invoices',false,db=>invoiceState(db,invoiceId,orderId));
}
export function invoiceArchivePdf(settings:DataSettings,instance:string,token:string,input:Input){
  keys(input,['orderId','invoiceId','correctionId']);
  const orderId=documentId(input.orderId),invoiceId=documentId(input.invoiceId),correctionId=input.correctionId===undefined?null:documentId(input.correctionId);
  return withDocumentAccess({settings,instance,token},'documents:issue',false,db=>{
    const row=correctionId?one<{number:string;pdf:Buffer}>(db,`SELECT c.number,c.pdf FROM invoice_corrections c
      JOIN reception_documents d ON d.id=c.invoice_id WHERE c.id=? AND d.id=? AND d.order_id=?`,correctionId,invoiceId,orderId):
      one<{number:string;pdf:Buffer}>(db,"SELECT number,pdf FROM reception_documents WHERE kind='invoice' AND id=? AND order_id=?",invoiceId,orderId);
    return row??fail('INVALID_TARGET');
  });
}
