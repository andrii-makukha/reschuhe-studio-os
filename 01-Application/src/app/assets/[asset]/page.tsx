import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { requirePageAccess } from '@/server/staff-access-http/page-access';
import { SESSION_COOKIE } from '@/server/staff-access-http/request-guards';
import { orderWorkspaceRuntime } from '@/server/order-workspace-http/order-runtime';
import { PersistentAssetWorkspace } from '@/order-workspace/persistent-asset-workspace';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export default async function AssetPage({params,searchParams}:{params:Promise<{asset:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}){
 await requirePageAccess('assets:read');
 const {asset}=await params,query=await searchParams;
 if(!uuid.test(asset)||typeof query.customer!=='string'||!uuid.test(query.customer)||(query.kind!=='B2C'&&query.kind!=='B2B'))notFound();
 const token=(await cookies()).get(SESSION_COOKIE)?.value;if(!token)redirect('/login');
 let code:string|null=null;
 try{orderWorkspaceRuntime().service.getAsset(token,{id:asset,accountId:query.customer,kind:query.kind});}
 catch(error){code=error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'?error.code:'STORAGE_UNAVAILABLE';}
 if(code==='NOT_FOUND'||code==='INVALID_INPUT'||code==='INVALID_RELATION')notFound();
 if(code==='FORBIDDEN')redirect('/access-denied');
 if(code)redirect('/login');
 return <PersistentAssetWorkspace assetId={asset}/>;
}
