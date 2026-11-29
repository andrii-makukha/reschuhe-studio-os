import 'server-only';
import {randomUUID} from 'node:crypto';
import type {CustomerKind} from '@/customer-workspace/customer-contract';
import type {Locale} from '@/localization/messages';
import {singleMailbox,type MailRecipient,type MailStatus} from '@/document-mail/contract';
import {pickupLetter,type PickupNotice} from '@/document-mail/pickup-notice';
import {many,one,type Sqlite} from '../customer-workspace/customer-repository';
import {openAccessDatabase,openReadonlyAccessDatabase} from '../database/access-database';
import type {DataSettings} from '../config/data-settings';
import {documentId,type DocumentContext,withDocumentAccess} from '../reception-documents/document-access';
import {fail,keys,type Input} from '../processing/lot-request';
import {sendingMailbox} from './mailbox';
import {envelope,otherAttempt} from './order-mail';
import {pickupNotice} from './pickup-state';
import {submitMail,type Submission} from './submission';

type Preference={orderId:string;recipient:string;locale:Locale};
function selected(input:Input):Preference {
  const {recipient,locale}=input;
  if(!singleMailbox(recipient)||(locale!=='de'&&locale!=='ru'))return fail('INVALID_INPUT');
  return {orderId:documentId(input.orderId),recipient,locale};
}
function currentRecipient(db:Sqlite,choice:Preference) {
  const {orderNumber,recipients,channel}=envelope(db,choice.orderId);
  const to=recipients.find(r=>r.address===choice.recipient);
  if(!to)return fail('CONFLICT');
  return {to,orderNumber,channel};
}
export function savePickupPreference(ctx:DocumentContext,input:Input) {
  keys(input,['action','orderId','recipient','locale','version']);
  const choice=selected(input);
  return withDocumentAccess(ctx,'workspace:communication',true,(db,actor)=>{
    currentRecipient(db,choice);
    const notice=pickupNotice(db,choice.orderId);
    if(!notice||notice.version!==input.version||!notice.counts.some(c=>c.pending>0))return fail('CONFLICT');
    db.prepare(`INSERT INTO pickup_notice_orders(order_id,actor_id,recipient,locale,version) VALUES(?,?,?,?,1)
      ON CONFLICT(order_id) DO UPDATE SET actor_id=excluded.actor_id,recipient=excluded.recipient,locale=excluded.locale,version=version+1`)
      .run(choice.orderId,actor,choice.recipient,choice.locale);
    return {saved:true};
  });
}
interface Last {id:string; state:MailStatus}
function lastAttempt(db:Sqlite,orderId:string) {
  return one<Last>(db,'SELECT id,state FROM pickup_mail WHERE order_id=? ORDER BY rowid DESC LIMIT 1',orderId);
}
interface Delivery {orderId:string;orderNumber:string;to:MailRecipient;locale:Locale;sender:string;actor:string;instance:string;notice:PickupNotice;previous:string|null;id:string;automatic:boolean}
function reserve(db:Sqlite,item:Delivery):Submission {
  const {orderId,orderNumber,to,locale,sender,actor,instance,notice,previous,id,automatic}=item;
  const letter=pickupLetter(locale,to,orderNumber,notice.counts);
  if(!letter)return fail('NOT_READY');
  const last=lastAttempt(db,orderId);
  if((last?.id??null)!==previous)return fail('CONFLICT');
  if(last&&last.state!=='failed'&&last.state!=='checkedFailed')return fail('MAIL_REVIEW_REQUIRED');
  db.prepare(`INSERT INTO pickup_mail(id,order_id,recipient,recipient_name,sender,locale,subject,body_text,counts,snapshot,actor_id,created_at,instance,previous_id,automatic)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,orderId,to.address,to.name,sender,locale,letter.subject,letter.text,JSON.stringify(notice.counts),
      notice.snapshot,actor,Date.now(),instance,previous,Number(automatic));
  db.prepare('UPDATE pickup_notice_orders SET queued=0 WHERE order_id=?').run(orderId);
  return {id,recipient:to.address,locale,letter};
}
export async function sendPickupNow(ctx:DocumentContext,input:Input) {
  keys(input,['action','orderId','recipient','name','locale','snapshot','previous','commandId','sender']);
  const choice=selected(input),id=documentId(input.commandId),previous=input.previous===null?null:documentId(input.previous);
  const {sender,name,snapshot}=input;
  if(!singleMailbox(sender)||typeof name!=='string'||typeof snapshot!=='string'||!/^[a-f0-9]{64}$/.test(snapshot))return fail('INVALID_INPUT');
  const replay=(db:Sqlite,actor:string)=>{
    if(otherAttempt(db,id,'pickup_mail'))return fail('CONFLICT');
    const old=one(db,'SELECT 1 FROM pickup_mail WHERE id=?',id);
    if(!old)return false;
    if(!one(db,`SELECT 1 FROM pickup_mail WHERE id=? AND order_id=? AND actor_id=? AND recipient=? AND recipient_name=?
      AND sender=? AND locale=? AND snapshot=? AND previous_id IS ? AND automatic=0`,id,choice.orderId,actor,choice.recipient,name,sender,choice.locale,snapshot,previous))return fail('CONFLICT');
    return true;
  };
  const channel=withDocumentAccess(ctx,'workspace:communication',false,(db,actor)=>replay(db,actor)?null:envelope(db,choice.orderId).channel);
  if(channel===null)return {id};
  const credential=await sendingMailbox(ctx.settings,channel);
  const message=withDocumentAccess(ctx,'workspace:communication',true,(db,actor)=>{
    if(replay(db,actor))return null;
    const {to,orderNumber,channel:current}=currentRecipient(db,choice),notice=pickupNotice(db,choice.orderId);
    if(current!==channel||!notice||notice.snapshot!==snapshot||credential.profile.address!==sender||to.name!==name)return fail('CONFLICT');
    return reserve(db,{...choice,id,previous,sender,to,orderNumber,actor,instance:ctx.instance,notice,automatic:false});
  });
  if(message)await submitMail(ctx.settings,ctx.instance,credential,'pickup_mail',message);
  return {id};
}

// Only orders enqueued by an actual final quality decision may send automatically.
// A missing or changed address, two possible contacts, or a refused handoff needs reception.
export async function drainPickupMail(settings:DataSettings,instance:string) {
  const reader=openReadonlyAccessDatabase(settings);
  let pending:{id:string;channel:CustomerKind}[];
  try{pending=many(reader.sqlite,`SELECT id,channel FROM (
      SELECT o.id,o.kind channel, row_number() OVER (PARTITION BY o.kind ORDER BY n.ready_at,o.id) position
      FROM pickup_notice_orders n JOIN orders o ON o.id=n.order_id WHERE n.queued=1
    ) WHERE position<=20 ORDER BY position,channel`);}
  finally{reader.close();}
  for(const {id:orderId,channel} of pending){
    let credential:Awaited<ReturnType<typeof sendingMailbox>>|null;
    try{credential=await sendingMailbox(settings,channel);}
    catch(error){
      if(!(error instanceof Error&&error.message==='MAIL_UNCONFIGURED'))continue;
      credential=null;
    }
    const connection=openAccessDatabase(settings),db=connection.sqlite;
    let message:Submission|null;
    try{message=db.transaction(()=>{
      const plan=one<{actor:string}>(db,'SELECT actor_id actor FROM pickup_notice_orders WHERE order_id=? AND queued=1',orderId);
      if(!plan)return null;
      db.prepare('UPDATE pickup_notice_orders SET queued=0 WHERE order_id=?').run(orderId);
      if(!credential||lastAttempt(db,orderId))return null;
      const notice=pickupNotice(db,orderId),{orderNumber,recipients,channel:current}=envelope(db,orderId);
      if(current!==channel||!notice||!notice.counts.some(c=>c.available)||notice.counts.some(c=>c.pending))return null;
      const to=notice.recipient?recipients.find(r=>r.address===notice.recipient):recipients.length===1?recipients[0]:null;
      if(!to)return null;
      return reserve(db,{id:randomUUID(),previous:null,orderId,orderNumber,to,locale:notice.locale,sender:credential.profile.address,
        actor:plan.actor,instance,notice,automatic:true});
    }).immediate();}finally{connection.close();}
    if(message&&credential)await submitMail(settings,instance,credential,'pickup_mail',message);
  }
}
