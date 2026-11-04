import { NextRequest, NextResponse } from 'next/server';
import type { OrderErrorCode } from '@/order-workspace/order-contract';
import { parseOrderRequest } from '@/server/order-workspace-http/order-request';
import { orderWorkspaceRuntime } from '@/server/order-workspace-http/order-runtime';
import { staffAccessRuntime } from '@/server/staff-access-http/access-runtime';
import { AccessRequestError, SESSION_COOKIE, assertAccessRequest, readAccessBody, constantTimeTextEqual, getAccessRuntime } from '@/server/staff-access-http/request-guards';
export const dynamic='force-dynamic';
export const runtime='nodejs';
type Context={params:Promise<{operation:string}>};
const known:readonly OrderErrorCode[]=['INVALID_INPUT','INVALID_CREDENTIALS','RATE_LIMITED','UNAUTHENTICATED','FORBIDDEN','REAUTHENTICATION_REQUIRED','PASSWORD_CHANGE_REQUIRED','CONFLICT','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE','NOT_FOUND','INVALID_RELATION','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','REVIEW_REQUIRED','EMPTY_ORDER','ASSET_ACTIVE','DUPLICATE_ASSET','IMMUTABLE_ORDER'];
function response(body:unknown,status=200){const result=NextResponse.json(body,{status});result.headers.set('Cache-Control','private, no-store, max-age=0');result.headers.set('Pragma','no-cache');result.headers.set('Vary','Cookie');return result;}
function failure(error:unknown){
 let code:OrderErrorCode|'INVALID_REQUEST'='STORAGE_UNAVAILABLE',status=503;
 if(error instanceof AccessRequestError){code=error.status===503?'STORAGE_UNAVAILABLE':'INVALID_REQUEST';status=error.status;}
 else if(error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'&&known.includes(error.code as OrderErrorCode)){
  code=error.code as OrderErrorCode;
  status=['INVALID_INPUT','INVALID_RELATION'].includes(code)?400:['UNAUTHENTICATED','INVALID_CREDENTIALS'].includes(code)?401:['FORBIDDEN','PASSWORD_CHANGE_REQUIRED','REAUTHENTICATION_REQUIRED'].includes(code)?403:code==='NOT_FOUND'?404:code==='RATE_LIMITED'?429:['CONFLICT','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','REVIEW_REQUIRED','EMPTY_ORDER','ASSET_ACTIVE','DUPLICATE_ASSET','IMMUTABLE_ORDER','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED'].includes(code)?409:503;
 }
 const result=response({ok:false,error:code},status);if(status===429)result.headers.set('Retry-After','60');return result;
}
/** PII queries stay in bounded POST bodies; pages serialize only opaque IDs. */
export async function POST(request:NextRequest,context:Context){
 try{
  const launch=getAccessRuntime();assertAccessRequest(request,launch.origin,true);
  const body=await readAccessBody(request,{maxKeys:24});
  const token=request.cookies.get(SESSION_COOKIE)?.value;
  if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))throw{code:'UNAUTHENTICATED'};
  const session=staffAccessRuntime().service.getSession(token);if(!session)throw{code:'UNAUTHENTICATED'};
  const csrf=request.headers.get('x-csrf-token');if(!csrf||!constantTimeTextEqual(csrf,session.csrfToken))throw new AccessRequestError(403);
  const {operation}=await context.params,input=parseOrderRequest(operation,body),{service}=orderWorkspaceRuntime();
  let result:unknown;
  switch(input.operation){
   case 'search-orders':result=service.searchOrders(token,input.input);break;
   case 'get-order':result=service.getOrder(token,input.input);break;
   case 'create-draft':result=service.createDraft(token,input.input);break;
   case 'update-draft':result=service.updateDraft(token,input.input);break;
   case 'add-item':result=service.addItem(token,input.input);break;
   case 'update-item':result=service.updateItem(token,input.input);break;
   case 'remove-item':result=service.removeItem(token,input.input);break;
   case 'review-order':result=service.reviewOrder(token,input.input);break;
   case 'register-order':result=service.registerOrder(token,input.input);break;
   case 'search-assets':result=service.searchAssets(token,input.input);break;
   case 'get-asset':result=service.getAsset(token,input.input);break;
   case 'asset-history':result=service.assetHistory(token,input.input);break;
  }
  return response({ok:true,data:result},input.operation==='create-draft'?201:200);
 }catch(error){return failure(error);}
}
export async function GET(request:NextRequest){try{assertAccessRequest(request,getAccessRuntime().origin,false);const result=failure(new AccessRequestError(405));result.headers.set('Allow','POST');return result;}catch(error){return failure(error);}}
