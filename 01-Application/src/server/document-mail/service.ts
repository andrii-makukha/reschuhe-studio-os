import 'server-only';
import {documentLetter} from '@/document-mail/letter';
import {pickupNotice} from './pickup-state';
import {sendPickupNow,savePickupPreference} from './pickup-delivery';
import {submitMail} from './submission';
import {sendMailboxCheck} from './self-check';
import {singleMailbox,type MailStatus,type MailView} from '@/document-mail/contract';
import type {DataSettings} from '../config/data-settings';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {digest} from '../passport/photo-files';
import {fail,keys,type Input} from '../processing/lot-request';
import {documentId,withDocumentAccess,type DocumentContext} from '../reception-documents/document-access';
import {attachment,envelope,history,mailDocuments,visibleStatus,otherAttempt} from './order-mail';
import {senderProfile,senderDirectory,sendingMailbox,commitSender,transport,validateSender} from './mailbox';

async function settingsAction(ctx:DocumentContext,input:Input) {
  withDocumentAccess(ctx,'workspace:finance',false,()=>undefined);
  if(input.action==='sender'){
    keys(input,['action']);
    const directory=await senderDirectory(ctx.settings);
    return withDocumentAccess(ctx,'workspace:finance',false,()=>directory);
  }
  const channel=input.channel;
  if(channel!=='B2C'&&channel!=='B2B')return fail('INVALID_INPUT');
  if(input.action==='assign-sender'){
    keys(input,['action','channel','address']);
    const address=input.address;
    if(!singleMailbox(address))return fail('INVALID_INPUT');
    return withDocumentAccess(ctx,'workspace:finance',true,()=>commitSender(ctx.settings,channel,{operation:'assign',address}));
  }
  keys(input,['action','channel','previous','address','host','port','username','password']);
  const previous=input.previous;
  if(previous!==null&&!singleMailbox(previous))return fail('INVALID_INPUT');
  const other=await senderProfile(ctx.settings,channel==='B2C'?'B2B':'B2C');
  if(typeof input.address==='string'&&other?.address.toLowerCase()===input.address.toLowerCase())return fail('MAIL_ADDRESS_IN_USE');
  const credential=validateSender(ctx.settings,input),smtp=transport(credential);
  try{await smtp.verify();}catch{return fail('MAIL_CONFIG_INVALID');}finally{smtp.close();}
  return withDocumentAccess(ctx,'workspace:finance',true,()=>commitSender(ctx.settings,channel,{operation:'save',credential,previous}));
}
interface Existing {id:string; document_id:string; order_id:string; locale:string; recipient:string; recipient_name:string; sender:string; actor_id:string; previous_id:string|null; state:MailStatus; created_at:number; instance:string}
async function send(ctx:DocumentContext,input:Input,orderId:string) {
  keys(input,['action','orderId','documentId','locale','recipient','name','sender','previous','commandId']);
  const id=documentId(input.commandId),document=documentId(input.documentId),previous=input.previous===null?null:documentId(input.previous);
  const {locale,recipient,name,sender}=input;
  if((locale!=='ru'&&locale!=='de')||!singleMailbox(recipient)||!singleMailbox(sender)||typeof name!=='string')return fail('INVALID_INPUT');
  // Replays may arrive after a contact or mailbox has changed. Return the original receipt.
  function replay(db:Sqlite,actor:string){
    if(otherAttempt(db,id,'document_mail'))return fail('CONFLICT');
    const prior=one<Existing>(db,'SELECT * FROM document_mail WHERE id=?',id);
    if(prior){
      if(prior.actor_id!==actor||prior.order_id!==orderId||prior.document_id!==document||prior.recipient!==recipient||prior.recipient_name!==name||prior.sender!==sender||prior.locale!==locale||prior.previous_id!==previous)return fail('CONFLICT');
      return true;
    }
    return false;
  }
  const channel=withDocumentAccess(ctx,'workspace:communication',false,(db,actor)=>replay(db,actor)?null:envelope(db,orderId).channel);
  if(channel===null)return {id};
  const credential=await sendingMailbox(ctx.settings,channel);
  const reserve=withDocumentAccess(ctx,'workspace:communication',true,(db,actor)=>{
    if(replay(db,actor))return null;
    const {orderNumber,recipients,channel:current}=envelope(db,orderId);
    if(current!==channel)return fail('CONFLICT');
    const to=recipients.find(r=>r.address===recipient&&r.name===name);
    if(!to)return fail('CONFLICT');
    const doc=mailDocuments(db,orderId).find(row=>row.id===document);
    if(!doc)return fail('INVALID_TARGET');
    const last=one<Existing>(db,'SELECT * FROM document_mail WHERE order_id=? AND document_id=? AND recipient=? ORDER BY rowid DESC LIMIT 1',orderId,document,recipient);
    if((last?.id??null)!==previous)return fail('CONFLICT');
    if(last&&['submitting','unknown'].includes(visibleStatus(last.state,last.id,last.instance,ctx.instance)))return fail('MAIL_REVIEW_REQUIRED');
    if(credential.profile.address!==sender)return fail('CONFLICT');
    const pdf=attachment(db,ctx.settings,orderId,doc);
    const letter=documentLetter(locale,to,orderNumber,doc);
    db.prepare(`INSERT INTO document_mail(id,order_id,document_id,kind,number,recipient,recipient_name,sender,locale,subject,body_text,pdf_hash,actor_id,created_at,instance,previous_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,orderId,document,doc.kind,doc.number,recipient,name,sender,locale,letter.subject,letter.text,digest(pdf),actor,Date.now(),ctx.instance,previous);
    return {letter,pdf,doc};
  });
  if(reserve){
    const {doc,pdf,letter}=reserve;
    await submitMail(ctx.settings,ctx.instance,credential,'document_mail',{id,recipient,locale,letter,pdf:{number:doc.number,bytes:pdf}});
  }
  return {id};
}
function reconcile(ctx:DocumentContext,input:Input,orderId:string) {
  keys(input,['action','orderId','id','accepted']);const id=documentId(input.id);
  if(typeof input.accepted!=='boolean')return fail('INVALID_INPUT');
  return withDocumentAccess(ctx,'workspace:finance',true,(db,actor)=>{
    const table=one(db,'SELECT 1 FROM mailbox_checks WHERE id=? AND order_id=?',id,orderId)?'mailbox_checks':
      one(db,'SELECT 1 FROM pickup_mail WHERE id=? AND order_id=?',id,orderId)?'pickup_mail':'document_mail';
    const prior=one<Existing>(db,'SELECT * FROM '+table+' WHERE id=? AND order_id=?',id,orderId);
    if(!prior||visibleStatus(prior.state,prior.id,prior.instance,ctx.instance)!=='unknown')return fail('CONFLICT');
    const now=Date.now(),state=input.accepted?'checkedAccepted':'checkedFailed';
    db.prepare('UPDATE '+table+' SET state=?,reviewed_at=?,reviewer_id=?,finished_at=coalesce(finished_at,?) WHERE id=?').run(state,now,actor,now,id);
    return {id};
  });
}
export async function documentMail(settings:DataSettings,instance:string,token:string,input:Input) {
  const ctx={settings,instance,token};
  if(input.action==='sender'||input.action==='save-sender'||input.action==='assign-sender')return settingsAction(ctx,input);
  const orderId=documentId(input.orderId);
  if(input.action==='save-pickup')return savePickupPreference(ctx,input);
  if(input.action==='send-pickup')return sendPickupNow(ctx,input);
  if(input.action==='send')return send(ctx,input,orderId);
  if(input.action==='check-mailbox')return sendMailboxCheck(ctx,input,orderId);
  if(input.action==='reconcile')return reconcile(ctx,input,orderId);
  keys(input,['action','orderId']);if(input.action!=='view')return fail('INVALID_INPUT');
  const channel=withDocumentAccess(ctx,'workspace:communication',false,db=>envelope(db,orderId).channel);
  const sender=(await senderProfile(settings,channel))?.address??null;
  return withDocumentAccess(ctx,'workspace:communication',false,(db):MailView=>{
    const current=envelope(db,orderId);
    if(current.channel!==channel)return fail('CONFLICT');
    return {...current,readiness:pickupNotice(db,orderId),documents:mailDocuments(db,orderId),history:history(db,orderId,instance),sender};
  });
}
