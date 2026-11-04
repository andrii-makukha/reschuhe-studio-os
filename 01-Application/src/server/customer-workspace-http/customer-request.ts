import 'server-only';
import type {
  CustomerAddressInput, CustomerKind, CustomerStatusFilter, CustomerSort, SearchCustomersInput,
  GetCustomerInput, FindCustomerDuplicatesInput, CustomerHistoryInput, OrganizationChildrenInput,
  GetOrganizationChildInput, CreatePrivateCustomerInput, CreateOrganizationInput, UpdatePrivateCustomerInput,
  UpdateOrganizationInput, SetCustomerArchivedInput, CreateOrganizationContactInput, UpdateOrganizationContactInput,
  CreateOrganizationalUnitInput, UpdateOrganizationalUnitInput, SetOrganizationChildArchivedInput,
} from '@/customer-workspace/customer-contract';
import { AccessRequestError, assertBodyKeys } from '@/server/staff-access-http/request-guards';

type Body = Record<string, unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const commonFields = ['displayName','phone','email','address'] as const;
const privateFields = [...commonFields,'firstName','lastName'] as const;
const organizationFields = [...commonFields,'legalName','tradingName'] as const;
const contactFields = ['displayName','firstName','lastName','roleLabel','phone','email','unitId','isPrimary'] as const;
const unitFields = ['name','parentId'] as const;
const childCommand = ['commandId','organizationId','expectedAccountVersion'] as const;
const paginationKeys = ['limit','offset'] as const;
function text(body: Body, key: string): string {
  const value=body[key];
  if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>1024)throw new AccessRequestError();
  return value;
}
function id(body: Body,key: string): string { const value=text(body,key);if(!uuid.test(value))throw new AccessRequestError();return value; }
function commandId(body: Body): string {const value=text(body,'commandId');if(!uuid.test(value))throw new AccessRequestError();return value;}
function integer(body: Body,key: string,minimum=1): number {const value=body[key];if(typeof value!=='number'||!Number.isSafeInteger(value)||value<minimum)throw new AccessRequestError();return value;}
function flag(body: Body,key: string): boolean {const value=body[key];if(typeof value!=='boolean')throw new AccessRequestError();return value;}
function optionalFlag(body: Body,key:string): { [field: string]: boolean } {return body[key]===undefined?{}:{[key]:flag(body,key)};}
function kind(body:Body):CustomerKind {if(body.kind!=='B2C'&&body.kind!=='B2B')throw new AccessRequestError();return body.kind;}
function status(body:Body):CustomerStatusFilter|undefined {if(body.status===undefined)return undefined;if(typeof body.status!=='string'||!['active','archived','all'].includes(body.status))throw new AccessRequestError();return body.status as CustomerStatusFilter;}
function sort(body:Body):CustomerSort|undefined {if(body.sort===undefined)return undefined;if(typeof body.sort!=='string'||!['number-asc','number-desc','name-asc','updated-desc'].includes(body.sort))throw new AccessRequestError();return body.sort as CustomerSort;}
function optionalStrings(body:Body,keys:readonly string[]) {
  const result:Record<string,string|null>={};
  for(const key of keys)if(Object.hasOwn(body,key))result[key]=body[key]===null?null:text(body,key);
  return result;
}
function optionalQuery(body:Body){return body.query===undefined?{}:{query:text(body,'query')};}
function pagination(body:Body){return {...(body.limit===undefined?{}:{limit:integer(body,'limit')}),...(body.offset===undefined?{}:{offset:integer(body,'offset',0)})};}
function address(body:Body):{address?:CustomerAddressInput|null}{
  if(!Object.hasOwn(body,'address'))return{};
  if(body.address===null)return{address:null};
  if(!body.address||typeof body.address!=='object'||Array.isArray(body.address))throw new AccessRequestError();
  const source=body.address as Body,keys=['street','houseNumber','addressExtra','postalCode','city','countryCode'];assertBodyKeys(source,keys);
  return{address:optionalStrings(source,keys)};
}
function sharedFields(body:Body){return{displayName:text(body,'displayName'),...optionalStrings(body,['phone','email']),...address(body)};}
function privateInput(body:Body){return{...sharedFields(body),...optionalStrings(body,['firstName','lastName']),...optionalFlag(body,'allowPossibleDuplicate')};}
function organizationInput(body:Body){return{...sharedFields(body),...optionalStrings(body,['legalName','tradingName']),...optionalFlag(body,'allowPossibleDuplicate')};}
function customerPatch(body:Body){return{...(body.displayName===undefined?{}:{displayName:text(body,'displayName')}),...optionalStrings(body,['phone','email']),...address(body),...optionalFlag(body,'allowPossibleDuplicate')};}
function privatePatch(body:Body){return{...customerPatch(body),...optionalStrings(body,['firstName','lastName'])};}
function organizationPatch(body:Body){return{...customerPatch(body),...optionalStrings(body,['legalName','tradingName'])};}
function contactPatch(body:Body){return{...(body.displayName===undefined?{}:{displayName:text(body,'displayName')}),...optionalStrings(body,['firstName','lastName','roleLabel','phone','email']),...(body.unitId===undefined?{}:{unitId:body.unitId===null?null:id(body,'unitId')}),...optionalFlag(body,'isPrimary')};}
function unitPatch(body:Body){return{...(body.name===undefined?{}:{name:text(body,'name')}),...(body.parentId===undefined?{}:{parentId:body.parentId===null?null:id(body,'parentId')})};}
function contactInput(body:Body){
  return{displayName:text(body,'displayName'),...optionalStrings(body,['firstName','lastName','roleLabel','phone','email']),...(body.unitId===undefined?{}:{unitId:body.unitId===null?null:id(body,'unitId')}),isPrimary:flag(body,'isPrimary')};
}
function unitInput(body:Body){return{name:text(body,'name'),...(body.parentId===undefined?{}:{parentId:body.parentId===null?null:id(body,'parentId')})};}
function childInput(body:Body){return{commandId:commandId(body),organizationId:id(body,'organizationId'),expectedAccountVersion:integer(body,'expectedAccountVersion')};}
export type CustomerRequest =
  | {operation:'search';input:SearchCustomersInput}|{operation:'get';input:GetCustomerInput}
  | {operation:'duplicates';input:FindCustomerDuplicatesInput}|{operation:'history';input:CustomerHistoryInput}
  | {operation:'contacts'|'units';input:OrganizationChildrenInput}|{operation:'contact'|'unit';input:GetOrganizationChildInput}
  | {operation:'create-private';input:CreatePrivateCustomerInput}|{operation:'create-organization';input:CreateOrganizationInput}
  | {operation:'update-private';input:UpdatePrivateCustomerInput}|{operation:'update-organization';input:UpdateOrganizationInput}
  | {operation:'archive-account';input:SetCustomerArchivedInput}
  | {operation:'create-contact';input:CreateOrganizationContactInput}|{operation:'update-contact';input:UpdateOrganizationContactInput}
  | {operation:'create-unit';input:CreateOrganizationalUnitInput}|{operation:'update-unit';input:UpdateOrganizationalUnitInput}
  | {operation:'archive-contact'|'archive-unit';input:SetOrganizationChildArchivedInput};

/** Strict transport parsing. Domain validation and authorization remain in the shared server service. */
export function parseCustomerRequest(operation:string,body:Body):CustomerRequest{
  switch(operation){
    case 'search':assertBodyKeys(body,['kind','query','status','sort',...paginationKeys]);return{operation,input:{kind:kind(body),...optionalQuery(body),status:status(body),sort:sort(body),...pagination(body)}};
    case 'get':assertBodyKeys(body,['kind','id']);return{operation,input:{kind:kind(body),id:id(body,'id')}};
    case 'duplicates':assertBodyKeys(body,['kind','displayName','phone','email','excludeAccountId']);return{operation,input:{kind:kind(body),displayName:text(body,'displayName'),...optionalStrings(body,['phone','email']),...(body.excludeAccountId===undefined?{}:{excludeAccountId:id(body,'excludeAccountId')})}};
    case 'history':assertBodyKeys(body,['kind','accountId',...paginationKeys]);return{operation,input:{kind:kind(body),accountId:id(body,'accountId'),...pagination(body)}};
    case 'contacts':case 'units':assertBodyKeys(body,['organizationId','query','status',...paginationKeys]);return{operation,input:{organizationId:id(body,'organizationId'),...optionalQuery(body),status:status(body),...pagination(body)}};
    case 'contact':case 'unit':assertBodyKeys(body,['organizationId','id']);return{operation,input:{organizationId:id(body,'organizationId'),id:id(body,'id')}};
    case 'create-private':assertBodyKeys(body,['commandId',...privateFields,'allowPossibleDuplicate']);return{operation,input:{commandId:commandId(body),...privateInput(body)}};
    case 'create-organization':assertBodyKeys(body,['commandId',...organizationFields,'allowPossibleDuplicate']);return{operation,input:{commandId:commandId(body),...organizationInput(body)}};
    case 'update-private':assertBodyKeys(body,['commandId','id','expectedVersion',...privateFields,'allowPossibleDuplicate']);return{operation,input:{commandId:commandId(body),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion'),...privatePatch(body)}};
    case 'update-organization':assertBodyKeys(body,['commandId','id','expectedVersion',...organizationFields,'allowPossibleDuplicate']);return{operation,input:{commandId:commandId(body),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion'),...organizationPatch(body)}};
    case 'archive-account':assertBodyKeys(body,['commandId','kind','id','expectedVersion','archived']);return{operation,input:{commandId:commandId(body),kind:kind(body),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion'),archived:flag(body,'archived')}};
    case 'create-contact':assertBodyKeys(body,[...childCommand,...contactFields]);return{operation,input:{...childInput(body),...contactInput(body)}};
    case 'update-contact':assertBodyKeys(body,[...childCommand,...contactFields,'id','expectedVersion']);return{operation,input:{...childInput(body),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion'),...contactPatch(body)}};
    case 'create-unit':assertBodyKeys(body,[...childCommand,...unitFields]);return{operation,input:{...childInput(body),...unitInput(body)}};
    case 'update-unit':assertBodyKeys(body,[...childCommand,...unitFields,'id','expectedVersion']);return{operation,input:{...childInput(body),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion'),...unitPatch(body)}};
    case 'archive-contact':case 'archive-unit':assertBodyKeys(body,[...childCommand,'id','expectedVersion','archived']);return{operation,input:{...childInput(body),id:id(body,'id'),expectedVersion:integer(body,'expectedVersion'),archived:flag(body,'archived')}};
    default:throw new AccessRequestError(404);
  }
}
