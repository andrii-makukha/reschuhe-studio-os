import 'server-only';
import {promisedDates} from '../service-pricing/express-capacity';
import type { AcceptPricingInput, AddPricingLineInput, CreateCommercialDraftInput, CreateServiceInput, GetPricingInput, GetServiceInput, PriceBasis, PriceHistoryInput, PublishPriceInput, RefreshPricingLineInput, RemovePricingLineInput, ReviseServiceInput, SaveTaxConfigurationInput, SearchServicesInput, ServiceFields, ServiceHistoryInput, SetLinePriceInput, TaxHistoryInput, PricingPagination } from '@/service-pricing/pricing-contract';
import type { CustomerKind } from '@/customer-workspace/customer-contract';
import { AccessRequestError, assertBodyKeys } from '@/server/staff-access-http/request-guards';
type Body=Record<string,unknown>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const serviceFields=['nameDe','nameRu','descriptionDe','descriptionRu','direction','units','categories','status'];
const paginationFields=['limit','offset'];
const commercialFields=['commandId','orderId','expectedVersion'];
function text(body:Body,key:string):string{const value=body[key];if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>8_000)throw new AccessRequestError();return value;}
function id(body:Body,key:string):string{const value=text(body,key);if(!uuid.test(value))throw new AccessRequestError();return value;}
function integer(body:Body,key:string,min=1):number{const value=body[key];if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min)throw new AccessRequestError();return value;}
function flag(body:Body,key:string):boolean{const value=body[key];if(typeof value!=='boolean')throw new AccessRequestError();return value;}
function basis(body:Body):PriceBasis{if(body.basis!=='NET'&&body.basis!=='GROSS')throw new AccessRequestError();return body.basis;}
function kind(body:Body):CustomerKind{if(body.kind!=='B2C'&&body.kind!=='B2B')throw new AccessRequestError();return body.kind;}
function unit(body:Body):'pair'|'piece'{if(body.unit!=='pair'&&body.unit!=='piece')throw new AccessRequestError();return body.unit;}
function optionalId(body:Body,key:string){return Object.hasOwn(body,key)?{[key]:body[key]===null?null:id(body,key)}:{};}
function optionalStrings(body:Body,keys:readonly string[]){const result:Record<string,string|null>={};for(const key of keys)if(Object.hasOwn(body,key))result[key]=body[key]===null?null:text(body,key);return result;}
function page(body:Body):PricingPagination{return{...(body.limit===undefined?{}:{limit:integer(body,'limit')}),...(body.offset===undefined?{}:{offset:integer(body,'offset',0)})};}
function query(body:Body){return body.query===undefined?{}:{query:text(body,'query')};}
function confirmBasis(body:Body){return body.basisChangeConfirmed===undefined?{}:{basisChangeConfirmed:flag(body,'basisChangeConfirmed')};}
function command(body:Body){return{commandId:id(body,'commandId')};}
function commercial(body:Body){return{...command(body),orderId:id(body,'orderId'),expectedVersion:integer(body,'expectedVersion')};}
function fields(body:Body):ServiceFields{
 if(body.direction!=='cleaning'&&body.direction!=='care'&&body.direction!=='drying'&&body.direction!=='disinfection'&&body.direction!=='protection')throw new AccessRequestError();
 if(body.status!=='active'&&body.status!=='archived')throw new AccessRequestError();
 if(!Array.isArray(body.units)||body.units.length<1||body.units.length>2||body.units.some(value=>value!=='pair'&&value!=='piece'))throw new AccessRequestError();
 if(!Array.isArray(body.categories)||body.categories.length>20||body.categories.some(value=>typeof value!=='string'||Buffer.byteLength(value,'utf8')>800))throw new AccessRequestError();
 return{nameDe:text(body,'nameDe'),nameRu:text(body,'nameRu'),direction:body.direction,status:body.status,units:body.units as ('pair'|'piece')[],categories:body.categories as string[],...optionalStrings(body,['descriptionDe','descriptionRu'])};
}
export type PricingRequest=
 |{operation:'install-studio-list';input:{commandId:string;taxConfigurationId:string|null}}
 |{operation:'add-selection';input:import('@/service-pricing/pricing-contract').AddPricingSelectionInput}
 |{operation:'capacity-settings'|'save-capacity'|'express-forecast';input:Body}
 |{operation:'search-services';input:SearchServicesInput}|{operation:'get-service';input:GetServiceInput}
 |{operation:'service-history';input:ServiceHistoryInput}|{operation:'price-history';input:PriceHistoryInput}
 |{operation:'list-tax-configurations';input:PricingPagination}|{operation:'tax-history';input:TaxHistoryInput}
 |{operation:'create-service';input:CreateServiceInput}|{operation:'revise-service';input:ReviseServiceInput}
 |{operation:'save-tax-configuration';input:SaveTaxConfigurationInput}|{operation:'publish-price';input:PublishPriceInput}
 |{operation:'get-pricing'|'review-pricing';input:GetPricingInput}|{operation:'create-commercial-draft';input:CreateCommercialDraftInput}
 |{operation:'add-line';input:AddPricingLineInput}|{operation:'refresh-line';input:RefreshPricingLineInput}
 |{operation:'set-line-price';input:SetLinePriceInput}|{operation:'remove-line';input:RemovePricingLineInput}|{operation:'accept-pricing';input:AcceptPricingInput};
/** Strict bounded transport. Authorization and all business arithmetic remain in the guarded module. */
export function parsePricingRequest(operation:string,body:Body):PricingRequest{
 switch(operation){
  case 'capacity-settings':case 'save-capacity':case 'express-forecast':return{operation,input:body};
  case 'search-services':{
   assertBodyKeys(body,['query','status',...paginationFields]);if(body.status!==undefined&&body.status!=='active'&&body.status!=='all')throw new AccessRequestError();return{operation,input:{...query(body),...page(body),...(body.status===undefined?{}:{status:body.status})}};
  }
  case 'get-service':assertBodyKeys(body,['serviceId']);return{operation,input:{serviceId:id(body,'serviceId')}};
  case 'service-history':assertBodyKeys(body,['serviceId',...paginationFields]);return{operation,input:{serviceId:id(body,'serviceId'),...page(body)}};
  case 'price-history':assertBodyKeys(body,['serviceId','kind','unit',...paginationFields]);return{operation,input:{serviceId:id(body,'serviceId'),kind:kind(body),unit:unit(body),...page(body)}};
  case 'list-tax-configurations':assertBodyKeys(body,paginationFields);return{operation,input:page(body)};
  case 'tax-history':assertBodyKeys(body,['code',...paginationFields]);return{operation,input:{code:text(body,'code'),...page(body)}};
  case 'create-service':assertBodyKeys(body,['commandId','code',...serviceFields]);return{operation,input:{...command(body),code:text(body,'code'),...fields(body)}};
  case 'revise-service':assertBodyKeys(body,['commandId','serviceId','expectedVersion',...serviceFields]);return{operation,input:{...command(body),serviceId:id(body,'serviceId'),expectedVersion:integer(body,'expectedVersion'),...fields(body)}};
  case 'save-tax-configuration':{
   assertBodyKeys(body,['commandId','code','expectedVersion','label','mode','rate','reason','active']);if(body.mode!=='vat'&&body.mode!=='unsupported')throw new AccessRequestError();return{operation,input:{...command(body),code:text(body,'code'),expectedVersion:integer(body,'expectedVersion',0),label:text(body,'label'),mode:body.mode,rate:body.rate===null?null:text(body,'rate'),reason:text(body,'reason'),active:flag(body,'active')}};
  }
  case 'publish-price':assertBodyKeys(body,['commandId','serviceId','expectedVersion','kind','unit','amount','basis','taxConfigurationId','sourceNote','active','basisChangeConfirmed']);return{operation,input:{...command(body),serviceId:id(body,'serviceId'),expectedVersion:integer(body,'expectedVersion',0),kind:kind(body),unit:unit(body),amount:text(body,'amount'),basis:basis(body),taxConfigurationId:id(body,'taxConfigurationId'),sourceNote:text(body,'sourceNote'),active:flag(body,'active'),...confirmBasis(body)}};
  case 'get-pricing':case 'review-pricing':assertBodyKeys(body,['orderId']);return{operation,input:{orderId:id(body,'orderId')}};
  case 'create-commercial-draft':assertBodyKeys(body,['commandId','orderId','expectedOrderVersion']);return{operation,input:{...command(body),orderId:id(body,'orderId'),expectedOrderVersion:integer(body,'expectedOrderVersion')}};
  case 'install-studio-list':
   assertBodyKeys(body,['commandId','taxConfigurationId']);
   return {operation,input:{...command(body),taxConfigurationId:body.taxConfigurationId===null?null:id(body,'taxConfigurationId')}};
  case 'add-selection': {
   assertBodyKeys(body,[...commercialFields,'orderItemId','selections']);
   if (!Array.isArray(body.selections) || !body.selections.length || body.selections.length > 20) throw new AccessRequestError();
   const selections=body.selections.map(entry=>{
    if(!entry || typeof entry!=='object' || Array.isArray(entry)) throw new AccessRequestError();
    assertBodyKeys(entry,['serviceId','priceVersionId']);
    return {serviceId:id(entry,'serviceId'),priceVersionId:id(entry,'priceVersionId')};
   });
   return {operation,input:{...commercial(body),orderItemId:id(body,'orderItemId'),selections}};
  }
  case 'add-line':assertBodyKeys(body,[...commercialFields,'orderItemId','serviceId','priceVersionId']);return{operation,input:{...commercial(body),orderItemId:id(body,'orderItemId'),serviceId:id(body,'serviceId'),...optionalId(body,'priceVersionId')}};
  case 'refresh-line':assertBodyKeys(body,[...commercialFields,'lineId','priceVersionId']);return{operation,input:{...commercial(body),lineId:id(body,'lineId'),...optionalId(body,'priceVersionId')}};
  case 'set-line-price':{
   assertBodyKeys(body,[...commercialFields,'lineId','source','amount','basis','taxConfigurationId','reason','basisChangeConfirmed']);if(body.source!=='manual'&&body.source!=='free')throw new AccessRequestError();return{operation,input:{...commercial(body),lineId:id(body,'lineId'),source:body.source,amount:text(body,'amount'),basis:basis(body),...optionalId(body,'taxConfigurationId'),reason:text(body,'reason'),...confirmBasis(body)}};
  }
  case 'remove-line':assertBodyKeys(body,[...commercialFields,'lineId']);return{operation,input:{...commercial(body),lineId:id(body,'lineId')}};
  case 'accept-pricing':{
   assertBodyKeys(body,[...commercialFields,'expectedOrderVersion','reviewDigest','agreementMethod','agreementParty','agreementBasis','agreementConfirmed','expressFeeLineIds','expressDates']);
   const fees = body.expressFeeLineIds;
   if (fees !== undefined && (!Array.isArray(fees) || fees.length>100 || !fees.every(value=>typeof value==='string' && uuid.test(value)))) throw new AccessRequestError();
   if(body.agreementMethod!=='in_person'&&body.agreementMethod!=='phone'&&body.agreementMethod!=='external')throw new AccessRequestError();return{operation,input:{...commercial(body),expectedOrderVersion:integer(body,'expectedOrderVersion'),reviewDigest:text(body,'reviewDigest'),agreementMethod:body.agreementMethod,agreementParty:text(body,'agreementParty'),agreementBasis:text(body,'agreementBasis'),agreementConfirmed:flag(body,'agreementConfirmed'), ...(body.expressDates===undefined?{}:{expressDates:promisedDates(body.expressDates)}),...(fees?{expressFeeLineIds:fees}:{})}};
  }
  default:throw new AccessRequestError(404);
 }
}
