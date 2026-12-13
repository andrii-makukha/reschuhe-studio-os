import 'server-only';
import {capacitySettings,changeCapacity,capacityPlan,promisedDates,reservePlan} from './express-capacity';
import { createHash, randomUUID } from 'node:crypto';
import type { CustomerKind } from '@/customer-workspace/customer-contract';
import type { AccessPermission, PricingPermission } from '@/staff-access/access-contract';
import { CALCULATION_POLICY_VERSION, PRICING_LIMITS, PRICING_MAX_LINES, PRICING_MAX_OFFSET, PRICING_REPLAY_MS, type AcceptPricingInput, type AcceptedLine, type AddPricingLineInput, type CatalogService, type CommercialSnapshot, type CreateCommercialDraftInput, type CreateServiceInput, type GetPricingInput, type GetServiceInput, type MoneyCalculation, type OrderPricing, type PriceHistoryInput, type PricingErrorCode, type PricingIssue, type PricingMutationResult, type PricingOperation, type PricingPage, type PricingPagination, type PricingReview, type PublishPriceInput, type RefreshPricingLineInput, type RemovePricingLineInput, type ReviseServiceInput, type SaveTaxConfigurationInput, type SearchServicesInput, type SetLinePriceInput, type TaxHistoryInput } from '@/service-pricing/pricing-contract';
import { calculateMoney, MoneyError, parseMoneyInput, parseRateInput } from '@/service-pricing/money-calculation';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import type { DataSettings } from '../config/data-settings';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { accountRow } from '../customer-workspace/customer-repository';
import { searchKey } from '../customer-workspace/customer-validation';
import * as orderRepository from '../order-workspace/order-repository';
import { PricingError } from './pricing-error';
import * as r from './pricing-repository';
import * as v from './pricing-validation';
import type { AddPricingSelectionInput } from '@/service-pricing/pricing-contract';
import { familyShares, included, suitableStudioRate, studioPriceSource, studioRateByCode, studioRates } from '@/service-pricing/studio-price-list';

export interface PricingServiceOptions { readonly runtimeInstanceId: string; readonly now?: () => number }
type Receipt = Omit<PricingMutationResult,'commandId'|'operation'|'replayed'>;
interface CommandRow { operation:string;required_permission:PricingPermission;payload_digest:string;result_json:string;completed_at:number;expires_at:number }
const hash = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const customerPermission = (kind:CustomerKind):AccessPermission => kind==='B2C'?'customers:read':'organizations:read';
const knownErrors:readonly PricingErrorCode[]=['INVALID_INPUT','UNAUTHENTICATED','FORBIDDEN','PASSWORD_CHANGE_REQUIRED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE','NOT_FOUND','INVALID_RELATION','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','CONFLICT','REVIEW_REQUIRED','CONDITIONS_INCOMPLETE','STALE_CONDITIONS','IMMUTABLE_COMMERCIAL','DUPLICATE_SERVICE','INVALID_MONEY','MONEY_OVERFLOW','BASIS_CONFIRMATION_REQUIRED','CAPACITY_CHANGED'];
function mapped(error:unknown):PricingError {if(error instanceof PricingError)return error;if(error instanceof MoneyError)return new PricingError(error.code);if(error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'&&knownErrors.includes(error.code as PricingErrorCode))return new PricingError(error.code as PricingErrorCode);return new PricingError('STORAGE_UNAVAILABLE');}
function page<T>(rows:readonly T[],input:{limit:number;offset:number}):PricingPage<T>{const more=rows.length>input.limit,allowed=input.offset+input.limit<=PRICING_MAX_OFFSET;return{items:rows.slice(0,input.limit),...input,hasMore:more&&allowed,limitReached:more&&!allowed};}
function applicable(service:ReturnType<typeof r.serviceView>,item:orderRepository.ItemRow){return service.status==='active'&&suitableStudioRate(service.code,item)&&service.units.includes(item.unit)&&(!service.categories.length||service.categories.includes(item.category));}
/** Existing staff guard and one short local transaction own every commercial state change. */
export function createOrderPricing(settings:DataSettings,options:PricingServiceOptions,transaction?:{sqlite:r.Sqlite;environment:{datasetId:string}}){
 const auth=createStaffAccess(settings,options),clock=options.now??Date.now;
 const now=()=>{const value=clock();return Number.isSafeInteger(value)&&value>=0&&value<=8_640_000_000_000_000?v.version(value,0):v.fail('STORAGE_UNAVAILABLE');};
 function safe<T>(action:()=>T):T{try{return action();}catch(error){throw mapped(error);}}
 function database<T>(readonly:boolean,action:(db:r.Sqlite,dataset:string)=>T):T{
  // F65: the one-screen intake composes registration, pricing and agreement as savepoints of one transaction.
  if(transaction){if(!transaction.sqlite.inTransaction)v.fail('STORAGE_UNAVAILABLE');return action(transaction.sqlite,transaction.environment.datasetId);}
  const connection=readonly?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);try{return action(connection.sqlite,connection.environment.datasetId);}finally{connection.close();}}
 function authorize(db:r.Sqlite,dataset:string,token:string,permission:AccessPermission){return auth.authorizeInTransaction(db,dataset,token,permission);}
 function read<T>(token:string,permission:PricingPermission,action:(db:r.Sqlite,guard:(permission:AccessPermission)=>void)=>T):T{return safe(()=>database(true,(db,dataset)=>db.transaction(()=>{authorize(db,dataset,token,permission);return action(db,extra=>{authorize(db,dataset,token,extra);});}).deferred()));}
 function orderScope(db:r.Sqlite,orderId:string,guard:(permission:AccessPermission)=>void){guard('orders:read');const row=orderRepository.orderRow(db,orderId);guard(customerPermission(row.kind));return row;}
 function editable(db:r.Sqlite,row:orderRepository.OrderRow){if(row.lifecycle!=='Registered'||r.acceptanceRow(db,row.id))v.fail('IMMUTABLE_COMMERCIAL');if(accountRow(db,row.account_id,row.kind).status!=='active')v.fail('ARCHIVED');}
 function draft(db:r.Sqlite,orderId:string,expectedVersion?:number){const row=r.draftRow(db,orderId)??v.fail('NOT_FOUND');if(expectedVersion!==undefined&&row.version!==expectedVersion)v.fail('CONFLICT');return row;}
 function bump(db:r.Sqlite,row:r.DraftRow,actor:string,time:number){if(row.version>=Number.MAX_SAFE_INTEGER)v.fail('LIMIT_REACHED');if(r.run(db,'UPDATE commercial_drafts SET version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?',time,actor,row.id,row.version).changes!==1)v.fail('CONFLICT');}
 function event(db:r.Sqlite,orderId:string|null,entityId:string,actor:string,type:string,time:number,previous:number|null,version:number,fields:readonly string[]){r.run(db,'INSERT INTO pricing_events(id,order_id,entity_id,actor_id,event_type,previous_version,version,occurred_at,changed_fields_json) VALUES(?,?,?,?,?,?,?,?,?)',randomUUID(),orderId,entityId,actor,type,previous,version,time,JSON.stringify(fields));}
 function receipt(entityId:string,version:number,order:orderRepository.OrderRow|null=null,draftId:string|null=null,acceptanceId:string|null=null,alreadyAccepted=false):Receipt{return{entityId,orderId:order?.id??null,draftId,version,orderVersion:order?.version??null,acceptanceId,alreadyAccepted};}
 function mutation(token:string,permission:PricingPermission,operation:PricingOperation,commandId:string,payload:unknown,perform:(db:r.Sqlite,actor:string,time:number,guard:(permission:AccessPermission)=>void)=>Receipt):PricingMutationResult{return safe(()=>database(false,(db,dataset)=>db.transaction(()=>{
  const actor=authorize(db,dataset,token,permission),fingerprint=hash({operation,payload}),time=now();let required:PricingPermission=permission;
  const guard=(extra:AccessPermission)=>{authorize(db,dataset,token,extra);if(extra==='pricing:override')required='pricing:override';};
  const previous=r.one<CommandRow>(db,'SELECT * FROM pricing_commands WHERE actor_id=? AND command_id=?',actor.employeeId,commandId);
  if(previous){if(previous.operation!==operation||previous.payload_digest!==fingerprint)v.fail('CONFLICT');if(!['catalog:read','catalog:manage','pricing:read','pricing:write','pricing:override','pricing:accept'].includes(previous.required_permission))v.fail('STORAGE_UNAVAILABLE');guard(previous.required_permission);if(time<previous.completed_at||time>=previous.expires_at)v.fail('COMMAND_EXPIRED');const stored=JSON.parse(previous.result_json) as PricingMutationResult;
   v.keys(stored,['commandId','operation','entityId','orderId','draftId','version','orderVersion','acceptanceId','replayed','alreadyAccepted']);if(stored.commandId!==commandId||stored.operation!==operation||typeof stored.alreadyAccepted!=='boolean')v.fail('STORAGE_UNAVAILABLE');v.id(stored.entityId);v.version(stored.version);
   if(stored.orderId){const row=orderScope(db,v.id(stored.orderId),guard);if(stored.orderVersion===null||stored.orderVersion>row.version)v.fail('STORAGE_UNAVAILABLE');if(stored.draftId&&r.draftRow(db,row.id)?.id!==stored.draftId)v.fail('STORAGE_UNAVAILABLE');if(stored.acceptanceId&&r.acceptanceRow(db,row.id)?.id!==stored.acceptanceId)v.fail('STORAGE_UNAVAILABLE');}
   return {...stored,replayed:true};
  }
  const result:PricingMutationResult={commandId,operation,...perform(db,actor.employeeId,time,guard),replayed:false};
  r.run(db,'INSERT INTO pricing_commands(actor_id,command_id,operation,required_permission,payload_digest,result_json,completed_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',actor.employeeId,commandId,operation,required,fingerprint,JSON.stringify(result),time,time+PRICING_REPLAY_MS);return result;
 }).immediate()));}
 function saveRevision(db:r.Sqlite,id:string,version:number,fields:ReturnType<typeof v.service>,actor:string,time:number){r.run(db,'INSERT INTO service_catalog_revisions(service_id,version,name_de,name_ru,description_de,description_ru,direction,units_json,categories_json,status,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,version,fields.nameDe,fields.nameRu,fields.descriptionDe,fields.descriptionRu,fields.direction,JSON.stringify(fields.units),JSON.stringify(fields.categories),fields.status,time,actor);}
 function createService(token:string,input:CreateServiceInput){v.keys(input,['commandId','code',...v.serviceFields]);const commandId=v.id(input.commandId),code=v.code(input.code),fields=v.service(input);return mutation(token,'catalog:manage','create-service',commandId,{code,fields},(db,actor,time)=>{if(r.one(db,'SELECT id FROM service_catalog WHERE code=?',code))v.fail('CONFLICT');const id=randomUUID();r.run(db,'INSERT INTO service_catalog(id,code,version,created_at,created_by) VALUES(?,?,1,?,?)',id,code,time,actor);saveRevision(db,id,1,fields,actor,time);event(db,null,id,actor,'service-created',time,null,1,v.serviceFields);return receipt(id,1);});}
 function reviseService(token:string,input:ReviseServiceInput){v.keys(input,['commandId','serviceId','expectedVersion',...v.serviceFields]);const commandId=v.id(input.commandId),serviceId=v.id(input.serviceId),expectedVersion=v.version(input.expectedVersion),fields=v.service(input);return mutation(token,'catalog:manage','revise-service',commandId,{serviceId,expectedVersion,fields},(db,actor,time)=>{const current=r.serviceRow(db,serviceId);if(current.version!==expectedVersion)v.fail('CONFLICT');if(current.version>=Number.MAX_SAFE_INTEGER)v.fail('LIMIT_REACHED');saveRevision(db,serviceId,current.version+1,fields,actor,time);r.run(db,'UPDATE service_catalog SET version=version+1 WHERE id=? AND version=?',serviceId,current.version);event(db,null,serviceId,actor,'service-revised',time,current.version,current.version+1,v.serviceFields);return receipt(serviceId,current.version+1);});}
 function saveTaxConfiguration(token:string,input:SaveTaxConfigurationInput){v.keys(input,['commandId','code','expectedVersion','label','mode','rate','reason','active']);const commandId=v.id(input.commandId),code=v.code(input.code),expectedVersion=v.version(input.expectedVersion,0),label=v.text(input.label,PRICING_LIMITS.name,true)!,reason=v.text(input.reason,PRICING_LIMITS.reason,true)!,active=v.flag(input.active);if(input.mode!=='vat'&&input.mode!=='unsupported')v.fail('INVALID_INPUT');const mode=input.mode,rateText=input.rate,rate=rateText===null?null:safe(()=>parseRateInput(rateText));if(mode==='vat'&&rate===null||mode==='unsupported'&&rate!==null)v.fail('INVALID_INPUT');
  return mutation(token,'catalog:manage','save-tax-configuration',commandId,{code,expectedVersion,label,mode,rate,reason,active},(db,actor,time)=>{const old=r.one<r.TaxRow>(db,'SELECT * FROM tax_configuration_versions WHERE code=? AND is_current=1',code);if((old?.version??0)!==expectedVersion)v.fail('CONFLICT');const version=expectedVersion+1;if(!Number.isSafeInteger(version))v.fail('LIMIT_REACHED');if(old)r.run(db,'UPDATE tax_configuration_versions SET is_current=0 WHERE id=?',old.id);const id=randomUUID();r.run(db,'INSERT INTO tax_configuration_versions(id,code,version,is_current,label,mode,rate_bps,reason,active,recorded_at,recorded_by) VALUES(?,?,?,1,?,?,?,?,?,?,?)',id,code,version,label,mode,rate,reason,Number(active),time,actor);event(db,null,id,actor,'tax-revised',time,old?.version??null,version,['label','mode','rateBps','reason','active']);return receipt(id,version);});
 }
 function publishPrice(token:string,input:PublishPriceInput){v.keys(input,['commandId','serviceId','expectedVersion','kind','unit','amount','basis','taxConfigurationId','sourceNote','active','basisChangeConfirmed']);const commandId=v.id(input.commandId),serviceId=v.id(input.serviceId),expectedVersion=v.version(input.expectedVersion,0),kind=v.kind(input.kind),unit=v.unit(input.unit),amount=safe(()=>parseMoneyInput(input.amount)),basis=v.basis(input.basis),taxId=v.id(input.taxConfigurationId),sourceNote=v.text(input.sourceNote,PRICING_LIMITS.reason,true)!,active=v.flag(input.active),basisChangeConfirmed=input.basisChangeConfirmed===undefined?false:v.flag(input.basisChangeConfirmed);if(amount===0)v.fail('INVALID_MONEY');
  return mutation(token,'catalog:manage','publish-price',commandId,{serviceId,expectedVersion,kind,unit,amount,basis,taxId,sourceNote,active,basisChangeConfirmed},(db,actor,time)=>{const service=r.serviceView(db,r.revisionRow(db,serviceId));if(active&&(service.status!=='active'||!service.units.includes(unit)))v.fail('INVALID_RELATION');const tax=r.taxRow(db,taxId);if(active&&(tax.is_current!==1||tax.active!==1||tax.mode!=='vat'||tax.rate_bps===null))v.fail('CONDITIONS_INCOMPLETE');const old=r.one<r.PriceRow>(db,'SELECT * FROM service_price_versions WHERE service_id=? AND kind=? AND unit=? AND is_current=1',serviceId,kind,unit);if((old?.version??0)!==expectedVersion)v.fail('CONFLICT');if(old&&old.basis!==basis&&!basisChangeConfirmed)v.fail('BASIS_CONFIRMATION_REQUIRED');const version=expectedVersion+1;if(!Number.isSafeInteger(version))v.fail('LIMIT_REACHED');if(old)r.run(db,'UPDATE service_price_versions SET is_current=0 WHERE id=?',old.id);const id=randomUUID();r.run(db,'INSERT INTO service_price_versions(id,service_id,kind,unit,version,is_current,amount_cents,basis,currency,tax_configuration_id,source_note,active,recorded_at,recorded_by) VALUES(?,?,?,?,?,1,?,?,\'EUR\',?,?,?,?,?)',id,serviceId,kind,unit,version,amount,basis,taxId,sourceNote,Number(active),time,actor);event(db,null,id,actor,'price-revised',time,old?.version??null,version,['amountCents','basis','taxConfigurationId','sourceNote','active']);return receipt(id,version);});
 }
 function searchServices(token:string,input:SearchServicesInput={}){v.keys(input,['query','status','limit','offset']);const query=searchKey(v.text(input.query,PRICING_LIMITS.query)??''),pagination=v.page(input),status=input.status??'active';if(status!=='active'&&status!=='all')v.fail('INVALID_INPUT');return read(token,'catalog:read',(db,guard)=>{let management=false;try{guard('catalog:manage');management=true;}catch(error){if(!(error instanceof Error)||!('code'in error)||error.code!=='FORBIDDEN')throw error;}if(status==='all'&&!management)v.fail('FORBIDDEN');db.function('pricing_search_key',{deterministic:true},value=>typeof value==='string'?searchKey(value):'');const rows=r.many<r.ServiceRow>(db,`SELECT c.* FROM service_catalog c JOIN service_catalog_revisions s ON s.service_id=c.id AND s.version=c.version WHERE (?='all' OR s.status='active') AND (?='' OR instr(pricing_search_key(c.code),?)>0 OR instr(pricing_search_key(s.name_de),?)>0 OR instr(pricing_search_key(s.name_ru),?)>0) ORDER BY c.code,c.id LIMIT ? OFFSET ?`,status,query,query,query,query,pagination.limit+1,pagination.offset);return page(rows.map(row=>r.catalogView(db,row,management)),pagination);});}
 function getService(token:string,input:GetServiceInput):CatalogService{v.keys(input,['serviceId']);const id=v.id(input.serviceId);return read(token,'catalog:read',(db,guard)=>{let management=false;try{guard('catalog:manage');management=true;}catch(error){if(!(error instanceof Error)||!('code'in error)||error.code!=='FORBIDDEN')throw error;}const head=r.serviceRow(db,id),view=r.catalogView(db,head,management);if(view.status!=='active'&&!management)v.fail('NOT_FOUND');return view;});}
 function serviceHistory(token:string,input:GetServiceInput&PricingPagination){v.keys(input,['serviceId','limit','offset']);const id=v.id(input.serviceId),pagination=v.page(input);return read(token,'catalog:manage',db=>{r.serviceRow(db,id);return page(r.many<r.RevisionRow>(db,'SELECT * FROM service_catalog_revisions WHERE service_id=? ORDER BY version DESC LIMIT ? OFFSET ?',id,pagination.limit+1,pagination.offset).map(row=>r.serviceView(db,row)),pagination);});}
 function priceHistory(token:string,input:PriceHistoryInput){v.keys(input,['serviceId','kind','unit','limit','offset']);const id=v.id(input.serviceId),kind=v.kind(input.kind),unit=v.unit(input.unit),pagination=v.page(input);return read(token,'catalog:manage',db=>{r.serviceRow(db,id);return page(r.many<r.PriceRow>(db,'SELECT * FROM service_price_versions WHERE service_id=? AND kind=? AND unit=? ORDER BY version DESC LIMIT ? OFFSET ?',id,kind,unit,pagination.limit+1,pagination.offset).map(row=>r.priceView(db,row)),pagination);});}
 function listTaxConfigurations(token:string,input:PricingPagination={}){v.keys(input,['limit','offset']);const pagination=v.page(input);return read(token,'catalog:read',(db,guard)=>{let management=false;try{guard('catalog:manage');management=true;}catch(error){if(!(error instanceof Error)||!('code'in error)||error.code!=='FORBIDDEN')throw error;}return page(r.many<r.TaxRow>(db,'SELECT * FROM tax_configuration_versions WHERE is_current=1 AND (?=1 OR (active=1 AND mode=\'vat\' AND rate_bps IS NOT NULL)) ORDER BY code,id LIMIT ? OFFSET ?',Number(management),pagination.limit+1,pagination.offset).map(r.taxView),pagination);});}
 function taxHistory(token:string,input:TaxHistoryInput){v.keys(input,['code','limit','offset']);const code=v.code(input.code),pagination=v.page(input);return read(token,'catalog:manage',db=>page(r.many<r.TaxRow>(db,'SELECT * FROM tax_configuration_versions WHERE code=? ORDER BY version DESC LIMIT ? OFFSET ?',code,pagination.limit+1,pagination.offset).map(r.taxView),pagination));}
 function installStudioList(token:string,input:{commandId:string;taxConfigurationId:string|null}) {
  v.keys(input,['commandId','taxConfigurationId']);
  const commandId=v.id(input.commandId), selected=input.taxConfigurationId===null?null:v.id(input.taxConfigurationId);
  return mutation(token,'catalog:manage','install-studio-list',commandId,{taxId:selected},(db,actor,time)=>{
   const taxCode='RS_A2_VAT_19';
   let tax=selected?r.taxRow(db,selected):r.one<r.TaxRow>(db,'SELECT * FROM tax_configuration_versions WHERE code=? AND is_current=1',taxCode);
   if(!tax) {
    const id=randomUUID();
    r.run(db,`INSERT INTO tax_configuration_versions(id,code,version,is_current,label,mode,rate_bps,reason,active,recorded_at,recorded_by)
     VALUES(?,?,1,1,?,'vat',1900,?,1,?,?)`,id,taxCode,'ReSchuhe · MwSt. 19 %',studioPriceSource,time,actor);
    event(db,null,id,actor,'tax-revised',time,null,1,['rateBps','label','active']);
    tax=r.taxRow(db,id);
   }
   if(!tax.is_current || !tax.active || tax.mode!=='vat' || tax.rate_bps!==1900) v.fail('CONDITIONS_INCOMPLETE');
   const taxId=tax.id;
   for(const row of studioRates) {
    const existing=r.one<{id:string}>(db,'SELECT id FROM service_catalog WHERE code=?',row.code);
    if(existing) {
     const ours=r.one(db,"SELECT 1 FROM pricing_events WHERE entity_id=? AND event_type='service-created' AND instr(changed_fields_json,?)>0",existing.id,studioPriceSource);
     if(!ours) v.fail('CONFLICT');
     continue;
    }
    const serviceId=randomUUID();
    const description=row.kind==='inspection'?{de:'Eignung und Preis vor der Behandlung individuell vereinbaren.',ru:'Пригодность и цену согласуют индивидуально до начала работ.'}:
     row.kind==='extra'?{de:'Aufpreis zur Grundbehandlung nach Prüfung und mit Zustimmung.',ru:'Доплата к базовой обработке после осмотра и согласия клиента.'}:included;
    const fields=v.service({nameDe:row.de,nameRu:row.ru,descriptionDe:description.de,descriptionRu:description.ru,direction:row.direction,units:[row.unit],categories:[],status:'active'});
    r.run(db,'INSERT INTO service_catalog(id,code,version,created_at,created_by) VALUES(?,?,1,?,?)',serviceId,row.code,time,actor);
    saveRevision(db,serviceId,1,fields,actor,time);
    event(db,null,serviceId,actor,'service-created',time,null,1,[...v.serviceFields,studioPriceSource]);
    if(row.cents===null) continue;
    r.run(db,`INSERT INTO service_price_versions(id,service_id,kind,unit,version,is_current,amount_cents,basis,currency,tax_configuration_id,source_note,active,recorded_at,recorded_by)
     VALUES(?,?,'B2C',?,1,1,?,'GROSS','EUR',?,?,1,?,?)`,randomUUID(),serviceId,row.unit,row.cents,taxId,studioPriceSource,time,actor);
    event(db,null,serviceId,actor,'price-revised',time,null,1,['amountCents','basis','taxConfigurationId','active']);
   }
   return receipt(taxId,tax.version);
  });
 }
 function pricingView(db:r.Sqlite,order:orderRepository.OrderRow):OrderPricing{
  const accepted=r.acceptanceRow(db,order.id),saved=r.draftRow(db,order.id),draft=saved?r.draftView(db,saved):null,detail=orderRepository.orderDetail(db,order);
  if((order.lifecycle==='Accepted')!==(accepted!==null))v.fail('STORAGE_UNAVAILABLE');
  if(accepted){const acceptance=r.acceptanceView(accepted);return{order:detail,draft,acceptance,issues:[],calculation:acceptance.snapshot.calculation,readyForReview:false};}
  const issues:PricingIssue[]=[];if(!draft)issues.push({code:'NO_DRAFT',lineId:null,orderItemId:null});else if(!draft.lines.length)issues.push({code:'NO_LINES',lineId:null,orderItemId:null});
  const calculationInput=[];
  const rows=draft?.lines??[];
  const shares=familyShares(order.kind,rows,new Map(detail.items.map(item=>[item.id,item.position])));
  for(const item of detail.items) {
   const rates=rows.filter(line=>line.orderItemId===item.id).map(line=>studioRateByCode.get(line.service.code)).filter(row=>row!==undefined);
   if(rates.filter(row=>row.kind==='base').length>1 ||
      (rates.some(row=>row.kind==='extra') && rates.filter(row=>row.familyCents).length!==1))
    issues.push({code:'STUDIO_BASE',lineId:null,orderItemId:item.id});
  }
  for(const item of detail.items)if(!draft?.lines.some(line=>line.orderItemId===item.id))issues.push({code:'ITEM_UNCOVERED',lineId:null,orderItemId:item.id});
  for(const line of draft?.lines??[]){const item=detail.items.find(item=>item.id===line.orderItemId)!;
   if(line.unitPriceCents===null||line.basis===null)issues.push({code:'MISSING_PRICE',lineId:line.id,orderItemId:line.orderItemId});
   if(!line.taxConfiguration||line.taxConfiguration.rateBps===null)issues.push({code:'MISSING_TAX',lineId:line.id,orderItemId:line.orderItemId});
   if(line.taxConfiguration&&line.taxConfiguration.mode!=='vat')issues.push({code:'UNSUPPORTED_TAX',lineId:line.id,orderItemId:line.orderItemId});
   if(line.stale)issues.push({code:'STALE_CONDITIONS',lineId:line.id,orderItemId:line.orderItemId});
   if(!suitableStudioRate(line.service.code,item)||!line.service.units.includes(item.unit)||line.service.categories.length&&!line.service.categories.includes(item.category))issues.push({code:'INAPPLICABLE_SERVICE',lineId:line.id,orderItemId:line.orderItemId});
   if(line.unitPriceCents!==null&&line.basis!==null&&line.taxConfiguration?.mode==='vat'&&line.taxConfiguration.rateBps!==null)calculationInput.push({id:line.id,quantity:line.quantity,unitPriceCents:line.unitPriceCents,basis:line.basis,rateBps:line.taxConfiguration.rateBps,...(shares.has(line.id)?{familyPrice:shares.get(line.id)!}:{})});
  }
  let calculation:MoneyCalculation|null=null;
  if(draft?.lines.length&&calculationInput.length===draft.lines.length&&issues.every(issue=>issue.code==='STALE_CONDITIONS')){try{calculation=calculateMoney(calculationInput);}catch(error){if(error instanceof MoneyError&&error.code==='MONEY_OVERFLOW')issues.push({code:'MONEY_OVERFLOW',lineId:null,orderItemId:null});else throw error;}}
  return{order:detail,draft,acceptance:null,issues,calculation,readyForReview:order.lifecycle==='Registered'&&issues.length===0};
 }
 function getPricing(token:string,input:GetPricingInput){v.keys(input,['orderId']);const orderId=v.id(input.orderId);return read(token,'pricing:read',(db,guard)=>pricingView(db,orderScope(db,orderId,guard)));}
 function createCommercialDraft(token:string,input:CreateCommercialDraftInput){v.keys(input,['commandId','orderId','expectedOrderVersion']);const commandId=v.id(input.commandId),orderId=v.id(input.orderId),expectedOrderVersion=v.version(input.expectedOrderVersion);return mutation(token,'pricing:write','create-commercial-draft',commandId,{orderId,expectedOrderVersion},(db,actor,time,guard)=>{const order=orderScope(db,orderId,guard);editable(db,order);if(order.version!==expectedOrderVersion)v.fail('CONFLICT');const old=r.draftRow(db,orderId);if(old)return receipt(old.id,old.version,order,old.id);const id=randomUUID();r.run(db,'INSERT INTO commercial_drafts(id,order_id,version,created_at,created_by,updated_at,updated_by) VALUES(?,?,1,?,?,?,?)',id,orderId,time,actor,time,actor);event(db,orderId,id,actor,'draft-created',time,null,1,[]);return receipt(id,1,order,id);});}
 function command(input:{commandId:string;orderId:string;expectedVersion:number}){return{commandId:v.id(input.commandId),orderId:v.id(input.orderId),expectedVersion:v.version(input.expectedVersion)};}
 function catalogPrice(db:r.Sqlite,order:orderRepository.OrderRow,item:orderRepository.ItemRow,serviceId:string,priceId:string|null){const service=r.serviceView(db,r.revisionRow(db,serviceId));if(!applicable(service,item))v.fail('INVALID_RELATION');if(!priceId)return{service,price:null};const price=r.priceRow(db,priceId);if(price.service_id!==serviceId||price.kind!==order.kind||price.unit!==item.unit)v.fail('INVALID_RELATION');if(price.is_current!==1||price.active!==1)v.fail('STALE_CONDITIONS');const tax=r.taxRow(db,price.tax_configuration_id);if(tax.is_current!==1||tax.active!==1)v.fail('STALE_CONDITIONS');if(tax.mode!=='vat'||tax.rate_bps===null)v.fail('CONDITIONS_INCOMPLETE');return{service,price};}
 function insertCatalogLine(db:r.Sqlite, order:orderRepository.OrderRow, saved:r.DraftRow, item:orderRepository.ItemRow, serviceId:string, priceId:string|null, actor:string, time:number) {
  const itemId=item.id;
  if(r.one(db,'SELECT id FROM commercial_lines WHERE draft_id=? AND order_item_id=? AND service_id=?',saved.id,itemId,serviceId))v.fail('DUPLICATE_SERVICE');
  const selected=catalogPrice(db,order,item,serviceId,priceId),id=randomUUID();r.run(db,'INSERT INTO commercial_lines(id,draft_id,order_id,order_item_id,service_id,service_version,source,price_version_id,unit_price_cents,basis,tax_configuration_id,reason,created_at,created_by,updated_at,updated_by) VALUES(?,?,?,?,?,?,\'catalog\',?,?,?,?,NULL,?,?,?,?)',id,saved.id,order.id,itemId,serviceId,selected.service.version,selected.price?.id??null,selected.price?.amount_cents??null,selected.price?.basis??null,selected.price?.tax_configuration_id??null,time,actor,time,actor);
  event(db,order.id,id,actor,'line-added',time,saved.version,saved.version+1,['orderItemId','serviceId','priceVersionId']);
  return id;
 }
 function addToItem(token:string,operation:'add-line'|'add-selection', common:ReturnType<typeof command>,itemId:string,choices:readonly {serviceId:string;priceId:string|null}[]) {
  const payload=operation==='add-line'?{...common,itemId,...choices[0]}:{...common,itemId,choices};
  return mutation(token,'pricing:write',operation,common.commandId,payload,(db,actor,time,guard)=>{
   const order=orderScope(db,common.orderId,guard);
   editable(db,order);
   const saved=draft(db,order.id,common.expectedVersion);
   const item=orderRepository.items(db,order.id).find(item=>item.id===itemId)??v.fail('NOT_FOUND');
   if(r.lines(db,saved.id).length+choices.length>PRICING_MAX_LINES)v.fail('LIMIT_REACHED');
   let last=saved.id;
   for(const choice of choices) last=insertCatalogLine(db,order,saved,item,choice.serviceId,choice.priceId,actor,time);
   bump(db,saved,actor,time);
   return receipt(last,saved.version+1,order,saved.id);
  });
 }
 function addLine(token:string,input:AddPricingLineInput) {
  v.keys(input,['commandId','orderId','expectedVersion','orderItemId','serviceId','priceVersionId']);
  return addToItem(token,'add-line',command(input),v.id(input.orderItemId),[{serviceId:v.id(input.serviceId),priceId:v.optionalId(input.priceVersionId)}]);
 }
 function addSelection(token:string,input:AddPricingSelectionInput) {
  v.keys(input,['commandId','orderId','expectedVersion','orderItemId','selections']);
  if(!Array.isArray(input.selections)||input.selections.length<1||input.selections.length>20)v.fail('INVALID_INPUT');
  const choices=input.selections.map(row=>{
   v.keys(row,['serviceId','priceVersionId']);
   return {serviceId:v.id(row.serviceId),priceId:v.id(row.priceVersionId)};
  });
  return addToItem(token,'add-selection',command(input),v.id(input.orderItemId),choices);
 }
 function refreshLine(token:string,input:RefreshPricingLineInput){v.keys(input,['commandId','orderId','expectedVersion','lineId','priceVersionId']);const common=command(input),lineId=v.id(input.lineId),priceId=v.optionalId(input.priceVersionId);return mutation(token,'pricing:write','refresh-line',common.commandId,{...common,lineId,priceId},(db,actor,time,guard)=>{const order=orderScope(db,common.orderId,guard);editable(db,order);const saved=draft(db,order.id,common.expectedVersion),line=r.lineRow(db,saved,lineId);if(line.source!=='catalog')guard('pricing:override');const item=orderRepository.items(db,order.id).find(item=>item.id===line.order_item_id)??v.fail('NOT_FOUND'),selected=catalogPrice(db,order,item,line.service_id,priceId);r.run(db,'UPDATE commercial_lines SET service_version=?,source=\'catalog\',price_version_id=?,unit_price_cents=?,basis=?,tax_configuration_id=?,reason=NULL,updated_at=?,updated_by=? WHERE id=? AND draft_id=?',selected.service.version,selected.price?.id??null,selected.price?.amount_cents??null,selected.price?.basis??null,selected.price?.tax_configuration_id??null,time,actor,lineId,saved.id);bump(db,saved,actor,time);event(db,order.id,lineId,actor,'line-updated',time,saved.version,saved.version+1,['source','serviceVersion','priceVersionId']);return receipt(lineId,saved.version+1,order,saved.id);});}
 function setLinePrice(token:string,input:SetLinePriceInput){v.keys(input,['commandId','orderId','expectedVersion','lineId','source','amount','basis','taxConfigurationId','reason','basisChangeConfirmed']);const common=command(input),lineId=v.id(input.lineId),source=input.source,amount=safe(()=>parseMoneyInput(input.amount)),basis=v.basis(input.basis),taxId=v.optionalId(input.taxConfigurationId),reason=v.text(input.reason,PRICING_LIMITS.reason,true)!,basisChangeConfirmed=input.basisChangeConfirmed===undefined?false:v.flag(input.basisChangeConfirmed);if(source!=='manual'&&source!=='free'||source==='free'&&amount!==0||source==='manual'&&amount===0)v.fail('INVALID_INPUT');return mutation(token,'pricing:override','set-line-price',common.commandId,{...common,lineId,source,amount,basis,taxId,reason,basisChangeConfirmed},(db,actor,time,guard)=>{const order=orderScope(db,common.orderId,guard);editable(db,order);const saved=draft(db,order.id,common.expectedVersion),line=r.lineRow(db,saved,lineId);if(line.basis!==null&&line.basis!==basis&&!basisChangeConfirmed)v.fail('BASIS_CONFIRMATION_REQUIRED');if(taxId){const tax=r.taxRow(db,taxId);if(tax.is_current!==1||tax.active!==1)v.fail('STALE_CONDITIONS');}const service=r.serviceView(db,r.revisionRow(db,line.service_id));const item=orderRepository.items(db,order.id).find(item=>item.id===line.order_item_id)??v.fail('NOT_FOUND');if(!applicable(service,item))v.fail('INVALID_RELATION');r.run(db,'UPDATE commercial_lines SET service_version=?,source=?,price_version_id=NULL,unit_price_cents=?,basis=?,tax_configuration_id=?,reason=?,updated_at=?,updated_by=? WHERE id=? AND draft_id=?',service.version,source,amount,basis,taxId,reason,time,actor,line.id,saved.id);bump(db,saved,actor,time);event(db,order.id,line.id,actor,'line-updated',time,saved.version,saved.version+1,['source','unitPriceCents','basis','taxConfigurationId','reason']);return receipt(line.id,saved.version+1,order,saved.id);});}
 function removeLine(token:string,input:RemovePricingLineInput){v.keys(input,['commandId','orderId','expectedVersion','lineId']);const common=command(input),lineId=v.id(input.lineId);return mutation(token,'pricing:write','remove-line',common.commandId,{...common,lineId},(db,actor,time,guard)=>{const order=orderScope(db,common.orderId,guard);editable(db,order);const saved=draft(db,order.id,common.expectedVersion),line=r.lineRow(db,saved,lineId);if(line.source!=='catalog')guard('pricing:override');r.run(db,'DELETE FROM commercial_lines WHERE id=? AND draft_id=?',line.id,saved.id);bump(db,saved,actor,time);event(db,order.id,line.id,actor,'line-removed',time,saved.version,saved.version+1,[]);return receipt(line.id,saved.version+1,order,saved.id);});}
 function review(db:r.Sqlite,order:orderRepository.OrderRow):PricingReview{editable(db,order);const pricing=pricingView(db,order);if(!pricing.readyForReview||!pricing.draft||!pricing.calculation)v.fail(pricing.issues.some(issue=>issue.code==='STALE_CONDITIONS')?'STALE_CONDITIONS':'CONDITIONS_INCOMPLETE');const versions=pricing.draft.lines.map(line=>({lineId:line.id,service:line.service.version,price:line.priceVersion?.id??null,tax:line.taxConfiguration?.id??null,source:line.source}));return{pricing,reviewDigest:hash({orderVersion:order.version,draft:pricing.draft,versions,calculation:pricing.calculation,policy:CALCULATION_POLICY_VERSION}),orderVersion:order.version,draftVersion:pricing.draft.version,policyVersion:CALCULATION_POLICY_VERSION};}
 function getCapacity(token:string,input:Record<string,unknown>){v.keys(input,[]);return read(token,'catalog:manage',db=>capacitySettings(db,now()));}
 function saveCapacity(token:string,input:Record<string,unknown>){
  return safe(()=>database(false,(db,dataset)=>db.transaction(()=>{
   const actor=authorize(db,dataset,token,'catalog:manage');return changeCapacity(db,actor.employeeId,input,now());
  }).immediate()));
 }
 function forecast(token:string,input:Record<string,unknown>){
  v.keys(input,['orderId','expressFeeLineIds']);
  const orderId=v.id(input.orderId);
  if(!Array.isArray(input.expressFeeLineIds)||input.expressFeeLineIds.length>100)return v.fail('INVALID_INPUT');
  const ids=input.expressFeeLineIds.map(v.id);
  return read(token,'pricing:accept',(db,guard)=>capacityPlan(db,review(db,orderScope(db,orderId,guard)).pricing,ids,now()).rows);
 }
 function reviewPricing(token:string,input:GetPricingInput){v.keys(input,['orderId']);const orderId=v.id(input.orderId);return read(token,'pricing:accept',(db,guard)=>review(db,orderScope(db,orderId,guard)));}
 function acceptPricing(token:string,input:AcceptPricingInput){v.keys(input,['commandId','orderId','expectedVersion','expectedOrderVersion','reviewDigest','agreementMethod','agreementParty','agreementBasis','agreementConfirmed','expressFeeLineIds','expressDates']);
  if (input.expressFeeLineIds !== undefined && (!Array.isArray(input.expressFeeLineIds) || input.expressFeeLineIds.length>100)) v.fail('INVALID_INPUT');
  const dates=promisedDates(input.expressDates);
  const fees = (input.expressFeeLineIds ?? []).map(id=>v.id(id)).sort();
  if (!fees.length && Object.keys(dates).length)v.fail('INVALID_INPUT');
  if (new Set(fees).size !== fees.length) v.fail('INVALID_INPUT');
  const common=command(input),expectedOrderVersion=v.version(input.expectedOrderVersion),reviewDigest=v.digest(input.reviewDigest),method=input.agreementMethod,party=v.text(input.agreementParty,PRICING_LIMITS.party,true)!,basis=v.text(input.agreementBasis,PRICING_LIMITS.reason,true)!,confirmed=v.flag(input.agreementConfirmed);if(!['in_person','phone','external'].includes(method)||!confirmed)v.fail('INVALID_INPUT');return mutation(token,'pricing:accept','accept-pricing',common.commandId,{...common,expectedOrderVersion,reviewDigest,method,party,basis,confirmed,...(fees.length?{fees}:{}),...(Object.keys(dates).length?{dates}:{})},(db,actor,time,guard)=>{const order=orderScope(db,common.orderId,guard),existing=r.acceptanceRow(db,order.id);if(existing){if(order.lifecycle!=='Accepted')v.fail('STORAGE_UNAVAILABLE');
    const prior=r.acceptanceView(existing).snapshot;
    if(Object.keys(dates).some(item=>dates[item]!==prior.expressDates?.[item]) ||
       Object.entries(prior.expressDates??{}).some(([item,day])=>day!==(dates[item]??prior.items.find(i=>i.id===item)?.dueDate)))v.fail('CONFLICT');
    const previousFees = Object.values(prior.expressFees ?? {}).sort();
    if (fees.length !== previousFees.length || fees.some((id,index)=>id!==previousFees[index])) v.fail('CONFLICT');
    return receipt(existing.id,existing.draft_version,order,existing.draft_id,existing.id,true);}editable(db,order);if(order.version!==expectedOrderVersion)v.fail('CONFLICT');const checked=review(db,order),saved=checked.pricing.draft!;if(saved.version!==common.expectedVersion)v.fail('CONFLICT');if(checked.reviewDigest!==reviewDigest)v.fail('REVIEW_REQUIRED');if(order.version>=Number.MAX_SAFE_INTEGER)v.fail('LIMIT_REACHED');const calculation=checked.pricing.calculation!,customer=checked.pricing.order.customerSnapshot??v.fail('STORAGE_UNAVAILABLE');
   const lines:AcceptedLine[]=saved.lines.map(line=>{const result=calculation.lines.find(row=>row.id===line.id)??v.fail('STORAGE_UNAVAILABLE'),tax=line.taxConfiguration!;return{id:line.id,orderItemId:line.orderItemId,serviceId:line.service.serviceId,serviceCode:line.service.code,serviceVersion:line.service.version,nameDe:line.service.nameDe,nameRu:line.service.nameRu,source:line.source,priceVersionId:line.priceVersion?.id??null,priceVersion:line.priceVersion?.version??null,unit:line.unit,quantity:line.quantity,unitPriceCents:line.unitPriceCents!,basis:line.basis!,taxConfigurationId:tax.id,taxCode:tax.code,taxVersion:tax.version,taxMode:'vat',rateBps:tax.rateBps!,reason:line.reason,assignedBy:line.updatedBy,assignedAt:line.updatedAt,netCents:result.netCents,taxCents:result.taxCents,grossCents:result.grossCents,...(result.familyPrice?{familyPrice:result.familyPrice}:{})};});
   const expressFees: Record<string,string> = {};
   for (const id of fees) {
    const line = lines.find(entry=>entry.id===id) ?? v.fail('INVALID_INPUT');
    const item = checked.pricing.order.items.find(entry=>entry.id===line.orderItemId);
    if (!item?.dueDate || line.grossCents<=0 || expressFees[item.id] ||
        !lines.some(entry=>entry.orderItemId===item.id && entry.id!==line.id)) v.fail('CONDITIONS_INCOMPLETE');
    expressFees[item.id]=line.id;
   }
   const expressDates=fees.length?reservePlan(db,capacityPlan(db,checked.pricing,fees,time),dates):undefined;
   const snapshot:CommercialSnapshot={schemaVersion:1,...(fees.length?{expressFees,expressDates}:{}),orderId:order.id,orderNumber:order.display_number!,draftId:saved.id,draftVersion:saved.version,orderVersion:order.version,customer:{id:customer.id,kind:customer.kind,number:customer.number,displayName:customer.displayName},items:checked.pricing.order.items.map(({id,orderId,category,description,unit,quantity,assetId,assetNumber,dueDate})=>({id,orderId,category,description,unit,quantity,assetId,assetNumber,dueDate})),lines,calculation,agreement:{method,party,basis,confirmed:true,recordedAt:time,recordedBy:actor}};
   const id=randomUUID();r.run(db,'INSERT INTO commercial_acceptances(id,order_id,draft_id,draft_version,order_version,snapshot_json,recorded_at,recorded_by,agreement_method,agreement_party,agreement_basis) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,order.id,saved.id,saved.version,order.version,JSON.stringify(snapshot),time,actor,method,party,basis);
   if(r.run(db,"UPDATE orders SET lifecycle='Accepted',version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=? AND lifecycle='Registered'",time,actor,order.id,order.version).changes!==1)v.fail('CONFLICT');event(db,order.id,id,actor,'accepted',time,order.version,order.version+1,['lifecycle','commercialSnapshot','employeeRecordedAgreement']);return receipt(id,saved.version,orderRepository.orderRow(db,order.id),saved.id,id);
  });}
 return{installStudioList,addSelection,getCapacity,saveCapacity,forecast,searchServices,getService,serviceHistory,priceHistory,listTaxConfigurations,taxHistory,createService,reviseService,saveTaxConfiguration,publishPrice,getPricing,createCommercialDraft,addLine,refreshLine,setLinePrice,removeLine,reviewPricing,acceptPricing};
}
