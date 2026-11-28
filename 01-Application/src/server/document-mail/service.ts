import 'server-only';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {documentLetter,letterHtml,mailLogoCid} from '@/document-mail/letter';
import {singleMailbox,type MailStatus,type MailView} from '@/document-mail/contract';
import type {DataSettings} from '../config/data-settings';
import {openAccessDatabase} from '../database/access-database';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {digest} from '../passport/photo-files';
import {fail,keys,type Input} from '../processing/lot-request';
import {documentId,withDocumentAccess,type DocumentContext} from '../reception-documents/document-access';
import {activeSubmissions,attachment,envelope,history,mailDocuments,visibleStatus} from './order-mail';
import {failedStatus,senderProfile,sendingMailbox,storeSender,transport,validateSender} from './mailbox';

async function settingsAction(ctx:DocumentContext,input:Input) {
  if(input.action==='sender'){
    keys(input,['action']);
    withDocumentAccess(ctx,'workspace:finance',false,()=>undefined);
    const profile=await senderProfile(ctx.settings);
    return withDocumentAccess(ctx,'workspace:finance',false,()=>profile);
  }
  keys(input,['action','address','host','port','username','password']);
  withDocumentAccess(ctx,'workspace:finance',false,()=>undefined);
  const credential=validateSender(ctx.settings,input),smtp=transport(credential);
  try{await smtp.verify();}catch{return fail('MAIL_CONFIG_INVALID');}finally{smtp.close();}
  withDocumentAccess(ctx,'workspace:finance',false,()=>undefined);
  await storeSender(ctx.settings,credential);
  return credential.profile;
}
interface Existing {id:string; document_id:string; order_id:string; locale:string; recipient:string; recipient_name:string; sender:string; actor_id:string; previous_id:string|null; state:MailStatus; created_at:number; instance:string}
async function send(ctx:DocumentContext,input:Input,orderId:string) {
  keys(input,['action','orderId','documentId','locale','recipient','name','sender','previous','commandId']);
  const id=documentId(input.commandId),document=documentId(input.documentId),previous=input.previous===null?null:documentId(input.previous);
  const {locale,recipient,name,sender}=input;
  if((locale!=='ru'&&locale!=='de')||!singleMailbox(recipient)||!singleMailbox(sender)||typeof name!=='string')return fail('INVALID_INPUT');
  // Replays may arrive after a contact or mailbox has changed. Return the original receipt.
  function replay(db:Sqlite,actor:string){
    const prior=one<Existing>(db,'SELECT * FROM document_mail WHERE id=?',id);
    if(prior){
      if(prior.actor_id!==actor||prior.order_id!==orderId||prior.document_id!==document||prior.recipient!==recipient||prior.recipient_name!==name||prior.sender!==sender||prior.locale!==locale||prior.previous_id!==previous)return fail('CONFLICT');
      return true;
    }
    return false;
  }
  if(withDocumentAccess(ctx,'workspace:communication',false,replay))return {id};
  const credential=await sendingMailbox(ctx.settings);
  const logo=readFileSync(path.join(ctx.settings.applicationRoot,'public','brand','reschuhe-mail-mark.png'));
  const reserve=withDocumentAccess(ctx,'workspace:communication',true,(db,actor)=>{
    if(replay(db,actor))return null;
    const {orderNumber,recipients}=envelope(db,orderId);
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
    const {doc,pdf,letter}=reserve,smtp=transport(credential);
    activeSubmissions.add(id);
    let state:MailStatus;
    try{
      const info=await smtp.sendMail({from:{name:'ReSchuhe Studio',address:sender},to:{name:'',address:recipient},
        messageId:'<'+id+'@'+sender.split('@')[1]+'>',subject:letter.subject,text:letter.text,html:letterHtml(locale,letter,doc.number),
        attachments:[{filename:doc.number+'.pdf',content:pdf,contentType:'application/pdf'},
          {filename:'ReSchuhe.png',cid:mailLogoCid,content:logo,contentType:'image/png',contentDisposition:'inline'}]});
      state=info.accepted.length===1?'accepted':'unknown';
    }catch(error){state=failedStatus(error);}finally{smtp.close();}
    // SMTP may have accepted the message while the employee signed out. Persist only that attempt's outcome.
    try{
      const connection=openAccessDatabase(ctx.settings);
      try{connection.sqlite.prepare("UPDATE document_mail SET state=?,finished_at=? WHERE id=? AND instance=? AND state='submitting'").run(state,Date.now(),id,ctx.instance);}
      finally{connection.close();}
    }finally{activeSubmissions.delete(id);}
  }
  return {id};
}
function reconcile(ctx:DocumentContext,input:Input,orderId:string) {
  keys(input,['action','orderId','id','accepted']);const id=documentId(input.id);
  if(typeof input.accepted!=='boolean')return fail('INVALID_INPUT');
  return withDocumentAccess(ctx,'workspace:finance',true,(db,actor)=>{
    const prior=one<Existing>(db,'SELECT * FROM document_mail WHERE id=? AND order_id=?',id,orderId);
    if(!prior||visibleStatus(prior.state,prior.id,prior.instance,ctx.instance)!=='unknown')return fail('CONFLICT');
    const now=Date.now(),state=input.accepted?'checkedAccepted':'checkedFailed';
    db.prepare('UPDATE document_mail SET state=?,reviewed_at=?,reviewer_id=?,finished_at=coalesce(finished_at,?) WHERE id=?').run(state,now,actor,now,id);
    return {id};
  });
}
export async function documentMail(settings:DataSettings,instance:string,token:string,input:Input) {
  const ctx={settings,instance,token};
  if(input.action==='sender'||input.action==='save-sender')return settingsAction(ctx,input);
  const orderId=documentId(input.orderId);
  if(input.action==='send')return send(ctx,input,orderId);
  if(input.action==='reconcile')return reconcile(ctx,input,orderId);
  keys(input,['action','orderId']);if(input.action!=='view')return fail('INVALID_INPUT');
  withDocumentAccess(ctx,'workspace:communication',false,()=>undefined);
  const sender=(await senderProfile(settings))?.address??null;
  return withDocumentAccess(ctx,'workspace:communication',false,(db):MailView=>({
    ...envelope(db,orderId),documents:mailDocuments(db,orderId),history:history(db,orderId,instance),sender,
  }));
}
