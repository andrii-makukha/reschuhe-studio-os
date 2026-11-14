import { PHOTO_MAX_BYTES } from '@/passport/photo-contract';
import { AccessRequestError,readLimitedBytes } from '../staff-access-http/request-guards';
import { uuid } from '../processing/lot-request';

export async function readPhotoBody(request:Request) {
  const mime=request.headers.get('content-type')?.toLowerCase();
  if(!['image/jpeg','image/png','image/webp','image/heic','image/heif','application/octet-stream'].includes(mime??''))throw new AccessRequestError(415);
  const visitId=request.headers.get('x-visit-id'),commandId=request.headers.get('x-command-id');
  const data=request.headers.get('x-photo-details');
  if(!visitId||!uuid.test(visitId)||!commandId||!uuid.test(commandId)||!data||data.length>8500)throw new AccessRequestError();
  let details:Record<string,unknown>;
  try {
    const obj=JSON.parse(decodeURIComponent(data));
    if(!obj||Array.isArray(obj)||typeof obj!=='object'||Object.keys(obj).some(k=>!['angle','stage','caption','reason','replaces'].includes(k)))throw Error();
    details=obj;
  } catch {throw new AccessRequestError();}
  return {input:{...details,visitId,commandId},request};
}
export const photoBuffer=async(request:Request)=>Buffer.from(await readLimitedBytes(request,PHOTO_MAX_BYTES));
