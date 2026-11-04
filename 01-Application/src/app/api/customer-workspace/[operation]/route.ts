import { NextRequest, NextResponse } from 'next/server';
import type { CustomerErrorCode } from '@/customer-workspace/customer-contract';
import { parseCustomerRequest } from '@/server/customer-workspace-http/customer-request';
import { customerWorkspaceRuntime } from '@/server/customer-workspace-http/customer-runtime';
import { staffAccessRuntime } from '@/server/staff-access-http/access-runtime';
import { AccessRequestError, SESSION_COOKIE, assertAccessRequest, readAccessBody, constantTimeTextEqual, getAccessRuntime } from '@/server/staff-access-http/request-guards';
export const dynamic='force-dynamic';
export const runtime='nodejs';
type Context={params:Promise<{operation:string}>};
const errors:readonly CustomerErrorCode[]=['INVALID_INPUT','INVALID_CREDENTIALS','RATE_LIMITED','UNAUTHENTICATED','FORBIDDEN','REAUTHENTICATION_REQUIRED','PASSWORD_CHANGE_REQUIRED','CONFLICT','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE','NOT_FOUND','INVALID_RELATION','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','DUPLICATE_REVIEW_REQUIRED'];
function privateResponse(body:unknown,status=200){const response=NextResponse.json(body,{status});response.headers.set('Cache-Control','private, no-store, max-age=0');response.headers.set('Pragma','no-cache');response.headers.set('Vary','Cookie');return response;}
function failure(error:unknown){
  let code:CustomerErrorCode|'INVALID_REQUEST'='STORAGE_UNAVAILABLE',status=503;
  if(error instanceof AccessRequestError){code=error.status===503?'STORAGE_UNAVAILABLE':'INVALID_REQUEST';status=error.status;}
  else if(error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'&&errors.includes(error.code as CustomerErrorCode)){
    code=error.code as CustomerErrorCode;
    status=['INVALID_INPUT','INVALID_RELATION'].includes(code)?400:['UNAUTHENTICATED','INVALID_CREDENTIALS'].includes(code)?401:['FORBIDDEN','PASSWORD_CHANGE_REQUIRED','REAUTHENTICATION_REQUIRED'].includes(code)?403:code==='NOT_FOUND'?404:code==='RATE_LIMITED'?429:['CONFLICT','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','DUPLICATE_REVIEW_REQUIRED','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED'].includes(code)?409:503;
  }
  const result=privateResponse({ok:false,error:code},status);if(status===429)result.headers.set('Retry-After','60');return result;
}
/** Search terms stay in POST bodies, never the URL/history or diagnostic output. */
export async function POST(request:NextRequest,context:Context){
  try{
    const launch=getAccessRuntime();assertAccessRequest(request,launch.origin,true);
    const body=await readAccessBody(request,{maxKeys:16});
    const token=request.cookies.get(SESSION_COOKIE)?.value;
    if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))throw{code:'UNAUTHENTICATED'};
    const session=staffAccessRuntime().service.getSession(token);if(!session)throw{code:'UNAUTHENTICATED'};
    const csrf=request.headers.get('x-csrf-token');if(!csrf||!constantTimeTextEqual(csrf,session.csrfToken))throw new AccessRequestError(403);
    const {operation}=await context.params,input=parseCustomerRequest(operation,body),{service}=customerWorkspaceRuntime();
    let result:unknown;
    switch(input.operation){
      case 'search':result=await service.searchCustomers(token,input.input);break;
      case 'get':result=await service.getCustomer(token,input.input);break;
      case 'duplicates':result=await service.findDuplicates(token,input.input);break;
      case 'history':result=await service.listHistory(token,input.input);break;
      case 'contacts':result=await service.listContacts(token,input.input);break;
      case 'contact':result=await service.getContact(token,input.input);break;
      case 'units':result=await service.listUnits(token,input.input);break;
      case 'unit':result=await service.getUnit(token,input.input);break;
      case 'create-private':result=await service.createPrivateCustomer(token,input.input);break;
      case 'create-organization':result=await service.createOrganization(token,input.input);break;
      case 'update-private':result=await service.updatePrivateCustomer(token,input.input);break;
      case 'update-organization':result=await service.updateOrganization(token,input.input);break;
      case 'archive-account':result=await service.setCustomerArchived(token,input.input);break;
      case 'create-contact':result=await service.createContact(token,input.input);break;
      case 'update-contact':result=await service.updateContact(token,input.input);break;
      case 'archive-contact':result=await service.setContactArchived(token,input.input);break;
      case 'create-unit':result=await service.createUnit(token,input.input);break;
      case 'update-unit':result=await service.updateUnit(token,input.input);break;
      case 'archive-unit':result=await service.setUnitArchived(token,input.input);break;
    }
    return privateResponse({ok:true,data:result},input.operation.startsWith('create-')?201:200);
  }catch(error){return failure(error);}
}
export async function GET(request:NextRequest){
  try{assertAccessRequest(request,getAccessRuntime().origin,false);const response=failure(new AccessRequestError(405));response.headers.set('Allow','POST');return response;}catch(error){return failure(error);}
}
