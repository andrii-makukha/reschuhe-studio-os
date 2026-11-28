import 'server-only';
import type {CardPhoto, CardView, CardEdition, CustomerCard} from '@/order-card/contract';
import {getMessages, type Locale} from '@/localization/messages';
import {formatPairQuantity,formatPieceQuantity} from '@/localization/formatting';
import {defectKindLabel,defectSideLabel,defectZoneLabel} from '@/order-workspace/defect-location';
import {matchesOption,shoeTypes,shoeColors,shoeMaterials,visitConditions} from '@/order-workspace/shoe-presets';
import {included} from '@/service-pricing/studio-price-list';
import type {CommercialSnapshot} from '@/service-pricing/pricing-contract';
import {one,many,type Sqlite} from '../customer-workspace/customer-repository';
import {items,itemView,orderRow} from '../order-workspace/order-repository';
import {fail} from '../processing/lot-request';
import {digest,type FileRecord} from '../passport/photo-files';

type PhotoRow = CardPhoto & FileRecord;
const acceptedPhotoSql = `SELECT p.id, p.visit_id visitId, w.order_item_id itemId, p.stage,p.angle,
  p.original_hash,p.original_bytes,p.display_hash,p.display_bytes,p.thumb_hash,p.thumb_bytes
  FROM visit_photos p JOIN work_lots w ON w.id=p.visit_id AND w.order_id=p.order_id AND w.asset_id=p.asset_id
  JOIN order_items i ON i.id=w.order_item_id AND i.order_id=p.order_id AND i.asset_id=p.asset_id
  WHERE p.order_id=? AND NOT EXISTS (SELECT 1 FROM visit_photos newer WHERE newer.replaces=p.id)
  AND NOT EXISTS (SELECT 1 FROM photo_request_items r WHERE r.photo_id=p.id)
  AND coalesce((SELECT json_extract(d.signed_data,'$.evidence') FROM signing_issues s
    JOIN signed_customer_documents d ON d.issue_id=s.id JOIN orders o ON o.account_id=s.account_id
    WHERE o.id=p.order_id AND d.received_at<=p.created_at ORDER BY d.received_at DESC,s.id DESC LIMIT 1),1)=1
  AND NOT EXISTS (SELECT 1 FROM customer_consent_withdrawals c JOIN signing_issues s ON s.id=c.issue_id
    JOIN orders o ON o.account_id=s.account_id WHERE o.id=p.order_id AND c.purpose='evidence' AND c.at>=p.created_at)
  ORDER BY i.position, CASE p.stage WHEN 'before' THEN 1 WHEN 'defect' THEN 2 ELSE 3 END,p.created_at,p.id`;
function restricted(db:Sqlite,accountId:string) {
  // Signing is currently account-scoped. An explicit refusal or withdrawal in the latest signed instructions takes precedence.
  const latest=one<{permitted:number}>(db,`SELECT (json_extract(d.signed_data,'$.evidence')=1 AND NOT EXISTS
    (SELECT 1 FROM customer_consent_withdrawals c WHERE c.issue_id=i.id AND c.purpose='evidence')) permitted
    FROM signing_issues i JOIN signed_customer_documents d ON d.issue_id=i.id
    WHERE i.account_id=? ORDER BY d.received_at DESC,i.id DESC LIMIT 1`,accountId);
  return Boolean(latest && !latest.permitted);
}
export function photoOptions(db:Sqlite,orderId:string,accountId:string) {
  const photoRestricted=restricted(db,accountId);
  const photos=photoRestricted?[]:many<PhotoRow>(db,acceptedPhotoSql,orderId);
  return {photoRestricted,photos};
}
function photoSummary({id,itemId,visitId,stage,angle}:CardPhoto):CardPhoto {
  return {id,itemId,visitId,stage,angle};
}
const descriptionOptions=[...shoeTypes,...shoeColors,...shoeMaterials];
function localized(value:string,options:typeof shoeTypes,locale:Locale) {
  return options.find(option=>matchesOption(value,option))?.[locale]??value;
}
export function customerCardSource(db:Sqlite,orderId:string,locale:Locale) {
  const accepted=one<{id:string;snapshot_json:string}>(db,'SELECT id,snapshot_json FROM commercial_acceptances WHERE order_id=?',orderId);
  if(!accepted)return fail('NOT_READY');
  const source:CommercialSnapshot=JSON.parse(accepted.snapshot_json), order=orderRow(db,orderId);
  const inspections=new Map(items(db,orderId).map(row=>[row.id,itemView(row)]));
  const dictionary=getMessages(locale);
  // Resolve the wording of the accepted service revision; custom staff descriptions are not public fields.
  const revision=db.prepare<[string,number],{description_de:string|null;description_ru:string|null}>(
    'SELECT description_de,description_ru FROM service_catalog_revisions WHERE service_id=? AND version=?');
  const servicesByItem=new Map<string,CustomerCard['items'][number]['services']>();
  for(const line of source.lines){
    const wording=revision.get(line.serviceId,line.serviceVersion);
    const inclusion=wording?.description_de===included.de && wording.description_ru===included.ru?included[locale]:null;
    const services=servicesByItem.get(line.orderItemId)??[];
    services.push({name:locale==='de'?line.nameDe:line.nameRu,quantity:line.quantity,grossCents:line.grossCents,inclusion});
    servicesByItem.set(line.orderItemId,services);
  }
  const card:CustomerCard={
    orderNumber:source.orderNumber, customerName:source.customer.displayName,customerNumber:source.customer.number,
    contact:order.contact_snapshot_json?(JSON.parse(order.contact_snapshot_json) as {displayName:string}).displayName:null,
    acceptedAt:source.agreement.recordedAt,grossCents:source.calculation.grossCents,
    items:source.items.map(item=>{
      const inspection=inspections.get(item.id);
      if(!inspection)return fail('NOT_AVAILABLE');
      const defects=(inspection.defects??[]).map(d=>[dictionary[defectKindLabel[d.kind]],dictionary[defectZoneLabel[d.zone]],dictionary[defectSideLabel[d.side]]].join(' · '));
      if(inspection.defectZone && inspection.defectSide)defects.unshift([dictionary.damageLegacy,dictionary[defectZoneLabel[inspection.defectZone]],dictionary[defectSideLabel[inspection.defectSide]]].join(' · '));
      const due=source.expressDates?.[item.id]??item.dueDate;
      return {id:item.id,position:inspection.position,description:item.description.split(' · ').map(part=>localized(part,descriptionOptions,locale)).join(' · '),
        assetNumber:item.assetNumber,quantity:(item.unit==='pair'?formatPairQuantity:formatPieceQuantity)(item.quantity,locale),
        due:due?new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeZone:'Europe/Berlin'}).format(new Date(due.length===10?due+'T12:00:00Z':due)):null,
        condition:inspection.conditionNote?.split(' / ').map(part=>localized(part,visitConditions,locale)).join(' / ')??null,defects,
        services:servicesByItem.get(item.id)??[]};
    })
  };
  const {photos,photoRestricted}=photoOptions(db,orderId,source.customer.id);
  return {acceptanceId:accepted.id,card,photos,photoRestricted,review:digest(JSON.stringify([accepted.id,locale,card]))};
}
export function cardView(db:Sqlite,orderId:string,locale:Locale):CardView {
  const {card,photos,photoRestricted,review}=customerCardSource(db,orderId,locale);
  const history=many<CardEdition>(db,`SELECT id,number,version,issued_at issuedAt,locale,json_array_length(photo_slots) photoCount
    FROM customer_order_cards WHERE order_id=? ORDER BY version DESC`,orderId);
  return {card,photos:photos.map(photoSummary),photoRestricted,review,history};
}
export function chosenPhotos(photos:PhotoRow[],ids:string[]) {
  const chosen=photos.filter(photo=>ids.includes(photo.id));
  if(chosen.length!==ids.length)return fail('NOT_AVAILABLE');
  return chosen;
}
export {photoSummary};
