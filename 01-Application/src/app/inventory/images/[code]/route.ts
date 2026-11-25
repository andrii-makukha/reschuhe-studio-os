import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {requirePageAccess} from '@/server/staff-access-http/page-access';
import {illustrations} from '@/inventory/profile';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{code:string}>}){
  await requirePageAccess('workspace:inventory');
  const {code}=await params;
  if(!Object.hasOwn(illustrations,code))return new Response(null,{status:404});
  const file=path.resolve(process.cwd(),'../03-Documentation/02-Business-Workflows/ScarpaVapor',code+'.jpg');
  return new Response(new Uint8Array(await readFile(file)),{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store',Vary:'Cookie','X-Content-Type-Options':'nosniff'}});
}
