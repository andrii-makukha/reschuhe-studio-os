import {NextRequest,NextResponse} from 'next/server';
import type {PricingErrorCode} from '@/service-pricing/pricing-contract';
import {parsePricingRequest} from '@/server/service-pricing-http/pricing-request';
import {servicePricingRuntime} from '@/server/service-pricing-http/pricing-runtime';
import {staffAccessRuntime} from '@/server/staff-access-http/access-runtime';
import {AccessRequestError,SESSION_COOKIE,assertAccessRequest,readAccessBody,constantTimeTextEqual,getAccessRuntime} from '@/server/staff-access-http/request-guards';
export const dynamic='force-dynamic';export const runtime='nodejs';
type Context={params:Promise<{operation:string}>};
const known:readonly PricingErrorCode[]=['INVALID_INPUT','INVALID_CREDENTIALS','RATE_LIMITED','UNAUTHENTICATED','FORBIDDEN','REAUTHENTICATION_REQUIRED','PASSWORD_CHANGE_REQUIRED','CONFLICT','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE','NOT_FOUND','INVALID_RELATION','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','REVIEW_REQUIRED','CONDITIONS_INCOMPLETE','STALE_CONDITIONS','IMMUTABLE_COMMERCIAL','DUPLICATE_SERVICE','INVALID_MONEY','MONEY_OVERFLOW','CAPACITY_CHANGED','BASIS_CONFIRMATION_REQUIRED'];
function response(body:unknown,status=200){const result=NextResponse.json(body,{status});result.headers.set('Cache-Control','private, no-store, max-age=0');result.headers.set('Pragma','no-cache');result.headers.set('Vary','Cookie');return result;}
function failure(error:unknown){
 let code:PricingErrorCode|'INVALID_REQUEST'='STORAGE_UNAVAILABLE',status=503;
 if(error instanceof AccessRequestError){code=error.status===503?'STORAGE_UNAVAILABLE':'INVALID_REQUEST';status=error.status;}
 else if(error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'&&known.includes(error.code as PricingErrorCode)){
  code=error.code as PricingErrorCode;status=['INVALID_INPUT','INVALID_RELATION','INVALID_MONEY','MONEY_OVERFLOW'].includes(code)?400:['UNAUTHENTICATED','INVALID_CREDENTIALS'].includes(code)?401:['FORBIDDEN','PASSWORD_CHANGE_REQUIRED','REAUTHENTICATION_REQUIRED'].includes(code)?403:code==='NOT_FOUND'?404:code==='RATE_LIMITED'?429:['CONFLICT','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','REVIEW_REQUIRED','CONDITIONS_INCOMPLETE','STALE_CONDITIONS','IMMUTABLE_COMMERCIAL','DUPLICATE_SERVICE','CAPACITY_CHANGED','BASIS_CONFIRMATION_REQUIRED','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED'].includes(code)?409:503;
 }
 const result=response({ok:false,error:code},status);if(status===429)result.headers.set('Retry-After','60');return result;
}
/** No public price feed; terms and search text stay in POST bodies under the existing 16KiB limit. */
export async function POST(request:NextRequest,context:Context){
 try{
  const launch=getAccessRuntime();assertAccessRequest(request,launch.origin,true);const body=await readAccessBody(request,{maxKeys:24});
  const token=request.cookies.get(SESSION_COOKIE)?.value;if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))throw{code:'UNAUTHENTICATED'};
  const session=staffAccessRuntime().service.getSession(token);if(!session)throw{code:'UNAUTHENTICATED'};
  const csrf=request.headers.get('x-csrf-token');if(!csrf||!constantTimeTextEqual(csrf,session.csrfToken))throw new AccessRequestError(403);
  const {operation}=await context.params,input=parsePricingRequest(operation,body),{service}=servicePricingRuntime();let result:unknown;
  switch(input.operation){
   case 'capacity-settings':result=service.getCapacity(token,input.input);break;
   case 'save-capacity':result=service.saveCapacity(token,input.input);break;
   case 'express-forecast':result=service.forecast(token,input.input);break;
   case 'search-services':result=service.searchServices(token,input.input);break;
   case 'get-service':result=service.getService(token,input.input);break;
   case 'service-history':result=service.serviceHistory(token,input.input);break;
   case 'price-history':result=service.priceHistory(token,input.input);break;
   case 'list-tax-configurations':result=service.listTaxConfigurations(token,input.input);break;
   case 'tax-history':result=service.taxHistory(token,input.input);break;
   case 'create-service':result=service.createService(token,input.input);break;
   case 'revise-service':result=service.reviseService(token,input.input);break;
   case 'save-tax-configuration':result=service.saveTaxConfiguration(token,input.input);break;
   case 'publish-price':result=service.publishPrice(token,input.input);break;
   case 'get-pricing':result=service.getPricing(token,input.input);break;
   case 'create-commercial-draft':result=service.createCommercialDraft(token,input.input);break;
   case 'install-studio-list':result=service.installStudioList(token,input.input);break;
   case 'add-selection':result=service.addSelection(token,input.input);break;
   case 'add-line':result=service.addLine(token,input.input);break;
   case 'refresh-line':result=service.refreshLine(token,input.input);break;
   case 'set-line-price':result=service.setLinePrice(token,input.input);break;
   case 'remove-line':result=service.removeLine(token,input.input);break;
   case 'review-pricing':result=service.reviewPricing(token,input.input);break;
   case 'accept-pricing':result=service.acceptPricing(token,input.input);break;
  }
  return response({ok:true,data:result},input.operation==='create-service'||input.operation==='create-commercial-draft'?201:200);
 }catch(error){return failure(error);}
}
export async function GET(request:NextRequest){try{assertAccessRequest(request,getAccessRuntime().origin,false);const result=failure(new AccessRequestError(405));result.headers.set('Allow','POST');return result;}catch(error){return failure(error);}}
