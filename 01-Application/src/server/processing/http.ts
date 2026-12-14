import { NextRequest, NextResponse } from 'next/server';
import { getDataSettings, type DataSettings } from '@/server/config/data-settings';
import { staffAccessRuntime } from '@/server/staff-access-http/access-runtime';
import { AccessRequestError, SESSION_COOKIE, assertAccessRequest, constantTimeTextEqual, getAccessRuntime, readAccessBody } from '@/server/staff-access-http/request-guards';


function response(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control':'private, no-store, max-age=0', Pragma:'no-cache', Vary:'Cookie' } });
}
const statuses = { MAIL_ADDRESS_IN_USE:409, MAIL_UNCONFIGURED:409, MAIL_CONFIG_INVALID:409, MAIL_REVIEW_REQUIRED:409, CARD_PHOTO_LIMIT:409, EQUIPMENT_FAULT:409, STOCK_SHORT:409, DRYING_ACTIVE:409, DRY_PLACE_BUSY:409, GENERAL_ACTIVE:409, REVIEW_REQUIRED:409, PHOTO_DECODER_UNAVAILABLE:409, DEVICE_UNAVAILABLE:409, DEVICE_BUSY:409, CAMERA_NOT_STARTED:409, DEVICE_TIMEOUT:409, DEVICE_CANCELLED:409, INVALID_PHOTO:400, PHOTO_UNAVAILABLE:409, UNAUTHENTICATED:401, FORBIDDEN:403, PASSWORD_CHANGE_REQUIRED:403, INVALID_INPUT:400, INVALID_TAG:400, INVALID_SHELF:409, ALREADY_ISSUED:409, RETIRED_TAG:409, NOT_READY:409, WRONG_ORDER:409, NOT_HANDED_OVER:409, ASSET_ACTIVE:409, ARCHIVED:409, CLAIM_CLOSED:409, INVALID_TARGET:409, SPLIT_NOT_ALLOWED:409, SHIFT_REQUIRED:409, ACTIVE_SERVICE:409, CORRECTION_PENDING:409, SELF_REVIEW:409, SHIFT_OVERLAP:409, SERVICE_OVERLAP:409, INVALID_INTERVAL:400, INVALID_END:400, NOT_AVAILABLE:409, CONFLICT:409, PAUSE_REQUIRED:409, WORKER_BUSY:409, LOT_BUSY:409, CLOCK_CONFLICT:409, COMMAND_EXPIRED:409, SHELF_FULL:409, PRICE_CHANGED:409, IMMUTABLE_ORDER:409, IMMUTABLE_COMMERCIAL:409, STALE_CONDITIONS:409, CONDITIONS_INCOMPLETE:409, DUPLICATE_ASSET:409, EMPTY_ORDER:409, DUPLICATE_SERVICE:409, LIMIT_REACHED:409, INVALID_RELATION:400, NOT_FOUND:404, SCHEMA_INCOMPATIBLE:503, STORAGE_UNAVAILABLE:503 } as const;
function failure(error: unknown) {
  if (error instanceof AccessRequestError) return response({ok:false,error:error.status === 503 ? 'STORAGE_UNAVAILABLE':'INVALID_REQUEST'},error.status);
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && Object.hasOwn(statuses,error.code)
    ? error.code as keyof typeof statuses : 'STORAGE_UNAVAILABLE';
  return response({ok:false,error:code},statuses[code]);
}
type AuthorizedHandler<T>=(settings:DataSettings,instance:string,token:string,input:T)=>unknown;
async function authorized(request:NextRequest,launch:ReturnType<typeof getAccessRuntime>,handle:(settings:DataSettings,instance:string,token:string)=>unknown) {
  try {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return response({ok:false,error:'UNAUTHENTICATED'},401);
    const session = staffAccessRuntime().service.getSession(token);
    if (!session) return response({ok:false,error:'UNAUTHENTICATED'},401);
    const csrf = request.headers.get('x-csrf-token');
    if (!csrf || !constantTimeTextEqual(csrf,session.csrfToken)) throw new AccessRequestError(403);
    const result = await handle(getDataSettings(),launch.instanceId,token);
    return result instanceof NextResponse ? result : response({ok:true,data:result},200);
  } catch (error) { return failure(error); }
}
export function guardedBody<T>(request:NextRequest,read:(request:NextRequest)=>Promise<T>,handle:AuthorizedHandler<T>) {
  try {
    const launch=getAccessRuntime();
    assertAccessRequest(request,launch.origin,true);
    return authorized(request,launch,async(s,i,t)=>handle(s,i,t,await read(request)));
  } catch(error) {return failure(error);}
}
export async function guardedPost(request:NextRequest,handle:AuthorizedHandler<Record<string,unknown>>,maxKeys=8) {
  // Preserve validation order for established JSON endpoints, including their anonymous input errors.
  try {
    const launch=getAccessRuntime();
    assertAccessRequest(request,launch.origin,true);
    const input=await readAccessBody(request,{maxKeys});
    return await authorized(request,launch,(s,i,t)=>handle(s,i,t,input));
  } catch(error) {return failure(error);}
}
export function denyGet(request: NextRequest) {
  try {
    assertAccessRequest(request,getAccessRuntime().origin,false);
    const denied = response({ok:false,error:'INVALID_REQUEST'},405);
    denied.headers.set('Allow','POST');
    return denied;
  } catch (error) { return failure(error); }
}
