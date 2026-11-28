import 'server-only';
import type {Locale} from '@/localization/messages';
import type {IssuedCard} from '@/order-card/contract';
import type {DataSettings} from '../config/data-settings';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {digest,photoRoot,readPhotoFile} from '../passport/photo-files';
import {fail,keys,type Input} from '../processing/lot-request';
import {documentId,withDocumentAccess,type DocumentContext} from '../reception-documents/document-access';
import {cardView,chosenPhotos,customerCardSource,photoOptions,photoSummary} from './source';
import {storeLayout,restoreLayout,type PhotoSlot} from './photo-layout';
import {renderOrderCard} from './pdf';

function language(value:unknown):Locale {return value==='ru'||value==='de'?value:fail('INVALID_INPUT');}
function selection(input:Input){
  const {photos,version,review,confirmed}=input;
  if(!Array.isArray(photos)||typeof confirmed!=='boolean'||(photos.length>0)!==confirmed||
    typeof version!=='number'||!Number.isSafeInteger(version)||version<0||typeof review!=='string'||!/^[a-f0-9]{64}$/.test(review))return fail('INVALID_INPUT');
  const ids=photos.map(documentId).sort();
  if(new Set(ids).size!==ids.length)return fail('INVALID_INPUT');
  return {ids,version,review};
}
function versionOf(db:Sqlite,orderId:string) {
  return one<{version:number}>(db,'SELECT coalesce(max(version),0) version FROM customer_order_cards WHERE order_id=?',orderId)!.version;
}
function existing(db:Sqlite,id:string,actor:string,hash:string) {
  const prior=one<{actor_id:string;request_hash:string}>(db,'SELECT actor_id,request_hash FROM customer_order_cards WHERE id=?',id);
  if(prior && (prior.actor_id!==actor||prior.request_hash!==hash))return fail('CONFLICT');
  return Boolean(prior);
}
async function issue(context:DocumentContext,input:Input,orderId:string,locale:Locale) {
  keys(input,['action','orderId','locale','photos','confirmed','version','review','commandId']);
  const {ids,version,review}=selection(input),id=documentId(input.commandId);
  const hash=digest(JSON.stringify([orderId,locale,ids,version,review]));
  function reviewed(db:Sqlite) {
    const source=customerCardSource(db,orderId,locale);
    if(versionOf(db,orderId)!==version || source.review!==review)return fail('CONFLICT');
    const chosen=chosenPhotos(source.photos,ids);
    // Cap total decoded-document input before reading a single image from disk.
    if(chosen.reduce((sum,row)=>sum+row.display_bytes,0)>32*1024*1024)return fail('CARD_PHOTO_LIMIT');
    return {source,chosen};
  }
  const prepared=withDocumentAccess(context,'documents:issue',false,(db,actor)=>{
    if(existing(db,id,actor,hash))return null;
    return reviewed(db);
  });
  if(!prepared)return {id};
  const {source,chosen}=prepared,issuedAt=Date.now();
  const snapshot:IssuedCard={...source.card,template:'customer-order-card-v1',number:source.card.orderNumber+'-AK-'+String(version+1).padStart(2,'0'),
    issuedAt,locale,photos:chosen.map(photoSummary)};
  const images=chosen.map(row=>({id:row.id,bytes:readPhotoFile(photoRoot(context.settings),row,'display')}));
  const pdf=await renderOrderCard(snapshot,images.map(image=>image.bytes));
  const packed=storeLayout(pdf,images);
  return withDocumentAccess(context,'documents:issue',true,(db,actor)=>{
    if(!existing(db,id,actor,hash)){
      reviewed(db);
      db.prepare(`INSERT INTO customer_order_cards(id,order_id,acceptance_id,version,number,locale,actor_id,issued_at,request_hash,snapshot,pdf_layout,photo_slots,pdf_hash)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,orderId,source.acceptanceId,version+1,snapshot.number,locale,actor,issuedAt,hash,JSON.stringify(snapshot),packed.layout,JSON.stringify(packed.slots),packed.hash);
    }
    return {id};
  });
}
export function customerOrderCards(settings:DataSettings,instance:string,token:string,input:Input) {
  const context={settings,instance,token},orderId=documentId(input.orderId),locale=language(input.locale);
  if(input.action==='issue')return issue(context,input,orderId,locale);
  keys(input,['action','orderId','locale']);
  if(input.action!=='view')return fail('INVALID_INPUT');
  return withDocumentAccess(context,'documents:issue',false,db=>cardView(db,orderId,locale));
}
export function downloadOrderCard(settings:DataSettings,instance:string,token:string,input:Input) {
  keys(input,['id','orderId']);const orderId=documentId(input.orderId),id=documentId(input.id);
  return withDocumentAccess({settings,instance,token},'documents:issue',false,db=>readOrderCardPdf(db,settings,orderId,id));
}
export function readOrderCardPdf(db:Sqlite,settings:DataSettings,orderId:string,id:string) {
  const stored=one<{number:string;account_id:string;pdf_layout:Buffer;photo_slots:string;pdf_hash:string}>(db,`SELECT c.number,o.account_id,c.pdf_layout,c.photo_slots,c.pdf_hash
    FROM customer_order_cards c JOIN orders o ON o.id=c.order_id WHERE c.order_id=? AND c.id=?`,orderId,id);
  if(!stored)return fail('NOT_AVAILABLE');
  const slots:PhotoSlot[]=JSON.parse(stored.photo_slots);
  const allowed=slots.length?chosenPhotos(photoOptions(db,orderId,stored.account_id).photos,slots.map(slot=>slot.id)):[];
  const byId=new Map(allowed.map(row=>[row.id,row]));
  return {number:stored.number,pdf:restoreLayout(stored.pdf_layout,slots,photoId=>{
    const row=byId.get(photoId);if(!row)return fail('NOT_AVAILABLE');
    return readPhotoFile(photoRoot(settings),row,'display');
  },stored.pdf_hash)};
}
