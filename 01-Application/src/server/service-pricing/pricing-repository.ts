import 'server-only';
import type { CustomerKind } from '@/customer-workspace/customer-contract';
import type { OrderUnit } from '@/order-workspace/order-contract';
import type { CatalogService, CommercialAcceptance, CommercialDraft, PriceBasis, PriceRevision, PricingLine, PricingSource, ServiceDirection, ServiceRevision, TaxConfiguration } from '@/service-pricing/pricing-contract';
import { one, many, type Sqlite } from '../customer-workspace/customer-repository';
import { items } from '../order-workspace/order-repository';
import { fail } from './pricing-validation';
export { one, many, run, type Sqlite } from '../customer-workspace/customer-repository';
export interface ServiceRow { id:string;code:string;version:number;created_at:number;created_by:string }
export interface RevisionRow { service_id:string;version:number;name_de:string;name_ru:string;description_de:string|null;description_ru:string|null;direction:ServiceDirection;units_json:string;categories_json:string;status:'active'|'archived';recorded_at:number;recorded_by:string }
export interface TaxRow { id:string;code:string;version:number;is_current:number;label:string;mode:'vat'|'unsupported';rate_bps:number|null;reason:string;active:number;recorded_at:number;recorded_by:string }
export interface PriceRow { id:string;service_id:string;kind:CustomerKind;unit:OrderUnit;version:number;is_current:number;amount_cents:number;basis:PriceBasis;currency:'EUR';tax_configuration_id:string;source_note:string;active:number;recorded_at:number;recorded_by:string }
export interface DraftRow { id:string;order_id:string;version:number;created_at:number;created_by:string;updated_at:number;updated_by:string }
export interface LineRow { id:string;draft_id:string;order_id:string;order_item_id:string;service_id:string;service_version:number;source:PricingSource;price_version_id:string|null;unit_price_cents:number|null;basis:PriceBasis|null;tax_configuration_id:string|null;reason:string|null;created_at:number;created_by:string;updated_at:number;updated_by:string }
export interface AcceptanceRow { id:string;order_id:string;draft_id:string;draft_version:number;order_version:number;snapshot_json:string;recorded_at:number;recorded_by:string;agreement_method:string;agreement_party:string;agreement_basis:string }
export function serviceRow(db:Sqlite,id:string) { return one<ServiceRow>(db,'SELECT * FROM service_catalog WHERE id=?',id)??fail('NOT_FOUND'); }
export function revisionRow(db:Sqlite,id:string,version?:number) { const head=serviceRow(db,id);return one<RevisionRow>(db,'SELECT * FROM service_catalog_revisions WHERE service_id=? AND version=?',id,version??head.version)??fail('NOT_FOUND'); }
export function serviceView(db:Sqlite,row:RevisionRow):ServiceRevision { return {serviceId:row.service_id,code:serviceRow(db,row.service_id).code,version:row.version,nameDe:row.name_de,nameRu:row.name_ru,descriptionDe:row.description_de,descriptionRu:row.description_ru,direction:row.direction,units:JSON.parse(row.units_json),categories:JSON.parse(row.categories_json),status:row.status,recordedAt:row.recorded_at,recordedBy:row.recorded_by}; }
export function taxRow(db:Sqlite,id:string) { return one<TaxRow>(db,'SELECT * FROM tax_configuration_versions WHERE id=?',id)??fail('NOT_FOUND'); }
export function taxView(row:TaxRow):TaxConfiguration {return {id:row.id,code:row.code,version:row.version,current:row.is_current===1,label:row.label,mode:row.mode,rateBps:row.rate_bps,reason:row.reason,active:row.active===1,recordedAt:row.recorded_at,recordedBy:row.recorded_by};}
export function priceRow(db:Sqlite,id:string) { return one<PriceRow>(db,'SELECT * FROM service_price_versions WHERE id=?',id)??fail('NOT_FOUND'); }
export function priceView(db:Sqlite,row:PriceRow):PriceRevision {return {id:row.id,serviceId:row.service_id,kind:row.kind,unit:row.unit,version:row.version,current:row.is_current===1,amountCents:row.amount_cents,basis:row.basis,currency:row.currency,taxConfiguration:taxView(taxRow(db,row.tax_configuration_id)),sourceNote:row.source_note,active:row.active===1,recordedAt:row.recorded_at,recordedBy:row.recorded_by};}
export function catalogView(db:Sqlite,head:ServiceRow,management=true):CatalogService {return {...serviceView(db,revisionRow(db,head.id,head.version)),prices:many<PriceRow>(db,'SELECT * FROM service_price_versions WHERE service_id=? AND is_current=1 ORDER BY kind,unit',head.id).filter(row=>management||row.active===1).map(row=>priceView(db,row))};}
export function draftRow(db:Sqlite,orderId:string):DraftRow|null {return one<DraftRow>(db,'SELECT * FROM commercial_drafts WHERE order_id=?',orderId)??null;}
export function lines(db:Sqlite,draftId:string):LineRow[] {return many<LineRow>(db,'SELECT * FROM commercial_lines WHERE draft_id=? ORDER BY created_at,id',draftId);}
export function lineRow(db:Sqlite,draft:DraftRow,id:string):LineRow {return one<LineRow>(db,'SELECT * FROM commercial_lines WHERE id=? AND draft_id=? AND order_id=?',id,draft.id,draft.order_id)??fail('NOT_FOUND');}
export function lineView(db:Sqlite,row:LineRow):PricingLine {
 const item=items(db,row.order_id).find(item=>item.id===row.order_item_id)??fail('STORAGE_UNAVAILABLE');
 const service=serviceView(db,revisionRow(db,row.service_id,row.service_version)),head=serviceRow(db,row.service_id),current=revisionRow(db,row.service_id,head.version);
 const price=row.price_version_id?priceView(db,priceRow(db,row.price_version_id)):null,tax=row.tax_configuration_id?taxView(taxRow(db,row.tax_configuration_id)):null;
 const stale=head.version!==row.service_version||current.status!=='active'||!!price&&(!price.current||!price.active)||!!tax&&(!tax.current||!tax.active);
 return {id:row.id,draftId:row.draft_id,orderId:row.order_id,orderItemId:row.order_item_id,service,source:row.source,priceVersion:price,unitPriceCents:row.unit_price_cents,basis:row.basis,taxConfiguration:tax,reason:row.reason,unit:item.unit,quantity:item.quantity,stale,recordedAt:row.created_at,recordedBy:row.created_by,updatedAt:row.updated_at,updatedBy:row.updated_by};
}
export function draftView(db:Sqlite,row:DraftRow):CommercialDraft {return {id:row.id,orderId:row.order_id,version:row.version,createdAt:row.created_at,createdBy:row.created_by,updatedAt:row.updated_at,updatedBy:row.updated_by,lines:lines(db,row.id).map(row=>lineView(db,row))};}
export function acceptanceRow(db:Sqlite,orderId:string):AcceptanceRow|null {return one<AcceptanceRow>(db,'SELECT * FROM commercial_acceptances WHERE order_id=?',orderId)??null;}
export function acceptanceView(row:AcceptanceRow):CommercialAcceptance {return {id:row.id,orderId:row.order_id,draftId:row.draft_id,draftVersion:row.draft_version,orderVersion:row.order_version,snapshot:JSON.parse(row.snapshot_json),recordedAt:row.recorded_at,recordedBy:row.recorded_by};}
