import 'server-only';
import {singleMailbox,type MailStatus} from '@/document-mail/contract';
import {mailboxCheckLetter} from '@/document-mail/letter';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {fail,keys,type Input} from '../processing/lot-request';
import {documentId,withDocumentAccess,type DocumentContext} from '../reception-documents/document-access';
import {envelope,otherAttempt} from './order-mail';
import {sendingMailbox} from './mailbox';
import {submitMail,type Submission} from './submission';

// A manager tests delivery to the configured sender itself. No customer address or PDF is accepted.
export async function sendMailboxCheck(ctx:DocumentContext,input:Input,orderId:string) {
  keys(input,['action','orderId','sender','locale','commandId','previous']);
  const id=documentId(input.commandId),previous=input.previous===null?null:documentId(input.previous);
  const {sender,locale}=input;
  if(!singleMailbox(sender)||(locale!=='ru'&&locale!=='de'))return fail('INVALID_INPUT');
  function replay(db:Sqlite,actor:string){
    if(otherAttempt(db,id,'mailbox_checks'))return fail('CONFLICT');
    const existing=one<{order_id:string;sender:string;locale:string;actor_id:string;previous_id:string|null}>(db,'SELECT * FROM mailbox_checks WHERE id=?',id);
    if(!existing)return false;
    if(existing.order_id!==orderId||existing.sender!==sender||existing.locale!==locale||existing.actor_id!==actor||existing.previous_id!==previous)return fail('CONFLICT');
    return true;
  }
  const channel=withDocumentAccess(ctx,'workspace:finance',false,(db,actor)=>replay(db,actor)?null:envelope(db,orderId).channel);
  if(channel===null)return {id};
  const credential=await sendingMailbox(ctx.settings,channel);
  const submission=withDocumentAccess(ctx,'workspace:finance',true,(db,actor)=>{
    if(replay(db,actor))return null;
    const current=envelope(db,orderId),address=credential.profile.address;
    if(current.channel!==channel||address!==sender)return fail('CONFLICT');
    const last=one<{id:string;state:MailStatus}>(db,'SELECT id,state FROM mailbox_checks WHERE order_id=? AND sender=? ORDER BY rowid DESC LIMIT 1',orderId,address);
    if((last?.id??null)!==previous)return fail('CONFLICT');
    if(last&&(last.state==='submitting'||last.state==='unknown'))return fail('MAIL_REVIEW_REQUIRED');
    const letter=mailboxCheckLetter(locale,channel,current.orderNumber);
    db.prepare(`INSERT INTO mailbox_checks(id,order_id,sender,locale,subject,body_text,actor_id,created_at,instance,previous_id)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,orderId,address,locale,letter.subject,letter.text,actor,Date.now(),ctx.instance,previous);
    return {id,recipient:address,letter,locale} satisfies Submission;
  });
  if(submission)await submitMail(ctx.settings,ctx.instance,credential,'mailbox_checks',submission);
  return {id};
}
