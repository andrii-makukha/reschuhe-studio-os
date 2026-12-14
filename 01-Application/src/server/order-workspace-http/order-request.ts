import 'server-only';
import {defectFields} from '../order-workspace/order-validation';
import { validIntakeShelves } from '@/order-workspace/order-contract';
import type { CustomerKind } from '@/customer-workspace/customer-contract';
import type { AddOrderItemInput, AssetHistoryInput, CreateDraftInput, GetAssetInput, GetOrderInput, OrderItemFieldsInput, OrderListFilter, RegisterOrderInput, RemoveOrderItemInput, SearchAssetsInput, SearchOrdersInput, UpdateDraftInput, UpdateOrderItemInput } from '@/order-workspace/order-contract';
import { AccessRequestError, assertBodyKeys } from '@/server/staff-access-http/request-guards';
type Body = Record<string, unknown>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const itemFields=['mode','unit','quantity','assetId','identityConfirmed','category','description','brand','model','size','color','material','identifyingMarks','defectZone','defectSide','defects','conditionNote','observations','dueDate'];
const draftFields=['commandId','id','expectedVersion'];
const pageFields=['limit','offset'];
function text(body:Body,key:string):string {const value=body[key];if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>8_000)throw new AccessRequestError();return value;}
function id(body:Body,key:string):string {const value=text(body,key);if(!uuid.test(value))throw new AccessRequestError();return value;}
function integer(body:Body,key:string,minimum=1):number {const value=body[key];if(typeof value!=='number'||!Number.isSafeInteger(value)||value<minimum)throw new AccessRequestError();return value;}
function kind(body:Body):CustomerKind {if(body.kind!=='B2C'&&body.kind!=='B2B')throw new AccessRequestError();return body.kind;}
function strings(body:Body,keys:readonly string[]) {const result:Record<string,string|null>={};for(const key of keys)if(Object.hasOwn(body,key))result[key]=body[key]===null?null:text(body,key);return result;}
function optionalId(body:Body,key:string) {return Object.hasOwn(body,key)?{[key]:body[key]===null?null:id(body,key)}:{};}
function page(body:Body){return{...(body.limit===undefined?{}:{limit:integer(body,'limit')}),...(body.offset===undefined?{}:{offset:integer(body,'offset',0)})};}
function query(body:Body){return body.query===undefined?{}:{query:text(body,'query')};}
function draft(body:Body){return{commandId:id(body,'commandId'),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion')};}
function item(body:Body):OrderItemFieldsInput {
 if(body.mode!=='new'&&body.mode!=='existing'&&body.mode!=='group')throw new AccessRequestError();
 if(body.unit!=='pair'&&body.unit!=='piece')throw new AccessRequestError();
 if(body.identityConfirmed!==undefined&&typeof body.identityConfirmed!=='boolean')throw new AccessRequestError();
 return{...defectFields(body),mode:body.mode,unit:body.unit,quantity:integer(body,'quantity'),category:text(body,'category'),description:text(body,'description'),...optionalId(body,'assetId'),...(body.identityConfirmed===undefined?{}:{identityConfirmed:body.identityConfirmed}),...strings(body,['brand','model','size','color','material','identifyingMarks','conditionNote','observations','dueDate'])};
}
export type OrderRequest =
 |{operation:'search-orders';input:SearchOrdersInput}|{operation:'get-order'|'review-order';input:GetOrderInput}
 |{operation:'create-draft';input:CreateDraftInput}|{operation:'update-draft';input:UpdateDraftInput}
 |{operation:'add-item';input:AddOrderItemInput}|{operation:'update-item';input:UpdateOrderItemInput}|{operation:'remove-item';input:RemoveOrderItemInput}
 |{operation:'register-order';input:RegisterOrderInput}|{operation:'search-assets';input:SearchAssetsInput}
 |{operation:'get-asset';input:GetAssetInput}|{operation:'asset-history';input:AssetHistoryInput};
/** Transport allowlists are independent of domain authorization and validation. */
export function parseOrderRequest(operation:string,body:Body):OrderRequest {
 switch(operation){
  case 'search-orders':{
   assertBodyKeys(body,['query','accountId','kind','lifecycle',...pageFields]);
   if(body.lifecycle!==undefined&&!['all','Draft','Registered','Accepted','HandedOver','CancelledIntake'].includes(String(body.lifecycle)))throw new AccessRequestError();
   return{operation,input:{...query(body),...page(body),...(body.accountId===undefined?{}:{accountId:id(body,'accountId')}),...(body.kind===undefined?{}:{kind:kind(body)}),...(body.lifecycle===undefined?{}:{lifecycle:body.lifecycle as OrderListFilter})}};
  }
  case 'get-order':case 'review-order':assertBodyKeys(body,['id']);return{operation,input:{id:id(body,'id')}};
  case 'create-draft':assertBodyKeys(body,['commandId','accountId','kind','contactId','unitId','notes']);return{operation,input:{commandId:id(body,'commandId'),accountId:id(body,'accountId'),kind:kind(body),...optionalId(body,'contactId'),...optionalId(body,'unitId'),...strings(body,['notes'])}};
  case 'update-draft':assertBodyKeys(body,[...draftFields,'contactId','unitId','notes']);return{operation,input:{...draft(body),...optionalId(body,'contactId'),...optionalId(body,'unitId'),...strings(body,['notes'])}};
  case 'add-item':assertBodyKeys(body,[...draftFields,...itemFields]);return{operation,input:{...draft(body),...item(body)}};
  case 'update-item':assertBodyKeys(body,[...draftFields,...itemFields,'itemId']);return{operation,input:{...draft(body),itemId:id(body,'itemId'),...item(body)}};
  case 'remove-item':assertBodyKeys(body,[...draftFields,'itemId']);return{operation,input:{...draft(body),itemId:id(body,'itemId')}};
  case 'register-order': {
   assertBodyKeys(body,[...draftFields,'expectedCustomerVersion','reviewDigest','intakeShelves']);
   if (body.intakeShelves !== undefined && !validIntakeShelves(body.intakeShelves)) throw new AccessRequestError();
   return {operation,input:{...draft(body),expectedCustomerVersion:integer(body,'expectedCustomerVersion'),reviewDigest:text(body,'reviewDigest'),
     ...(body.intakeShelves ? {intakeShelves:body.intakeShelves} : {})}};
  }
  case 'search-assets':assertBodyKeys(body,['accountId','kind','query',...pageFields]);return{operation,input:{accountId:id(body,'accountId'),kind:kind(body),...query(body),...page(body)}};
  case 'get-asset':assertBodyKeys(body,['accountId','kind','id']);return{operation,input:{accountId:id(body,'accountId'),kind:kind(body),id:id(body,'id')}};
  case 'asset-history':assertBodyKeys(body,['accountId','kind','id',...pageFields]);return{operation,input:{accountId:id(body,'accountId'),kind:kind(body),id:id(body,'id'),...page(body)}};
  default:throw new AccessRequestError(404);
 }
}
