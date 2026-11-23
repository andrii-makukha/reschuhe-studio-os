import 'server-only';
import { photoReviewDay } from '@/passport/retention-review';
import type { AccessPermission } from '@/staff-access/access-contract';
import { photoStages, photoAngles, PHOTO_PAGE_SIZE, type VisitGallery, type VisitPhoto } from '@/passport/photo-contract';
import { one,many,type Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import type { DataSettings } from '../config/data-settings';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { keys,uuid,fail,type Input } from '../processing/lot-request';
import { agreedServices } from '../processing/accepted-scope';
import { digest,fileColumns,photoRoot,publishPhoto,readPhotoFile,type FileRecord,type Variant } from './photo-files';
import { preparePhoto, type PhotoFormat } from './photo-image';

type Visit={id:string;assetId:string;orderId:string;itemId:string;kind:'B2C'|'B2B';lifecycle:string};
type Scope={db:Sqlite;visit:Visit;actor:string;desk:boolean;authorize:(p:AccessPermission)=>void};
type Runtime={settings:DataSettings;instance:string;token:string};
const id=(s:unknown):string=>typeof s==='string'&&uuid.test(s)?s:fail('INVALID_INPUT');
function scoped<T>(runtime:Runtime,visitId:string,write:boolean,fn:(ctx:Scope)=>T) {
  const {settings,instance,token}=runtime;
  const c=write?openAccessDatabase(settings):openReadonlyAccessDatabase(settings);
  try {
    const db=c.sqlite;
    const tx=db.transaction(()=>{
      const auth=createStaffAccess(settings,{runtimeInstanceId:instance});
      const authorize=(p:AccessPermission)=>auth.authorizeInTransaction(db,c.environment.datasetId,token,p);
      const actor=authorize('shifts:self').employeeId;
      const desk=!!one(db,"SELECT 1 FROM employee_roles WHERE employee_id=? AND role IN ('Reception','Management')",actor);
      authorize(desk?'assets:read':'processing:work');
      const visit=one<Visit>(db,`SELECT w.id,w.asset_id assetId,w.order_id orderId,w.order_item_id itemId,o.kind,o.lifecycle
        FROM work_lots w JOIN orders o ON o.id=w.order_id WHERE w.id=? AND w.mode='individual' AND w.asset_id IS NOT NULL AND o.lifecycle<>'Draft'`,visitId);
      if(!visit)return fail(desk?'NOT_AVAILABLE':'FORBIDDEN');
      if(desk) {
        authorize(visit.kind==='B2C'?'customers:read':'organizations:read');
        if(write)authorize('orders:update');
      } else {
        const eligible=one(db,`SELECT 1 FROM active_asset_visits av WHERE av.work_lot_id=? AND av.asset_id=? AND
          (SELECT to_id FROM processing_events WHERE root_id=? AND part=0 ORDER BY version DESC LIMIT 1)=?`,visit.id,visit.assetId,visit.id,actor);
        if(!eligible||visit.lifecycle!=='Accepted')return fail('FORBIDDEN');
      }
      return fn({db,visit,actor,desk,authorize});
    });
    return write?tx.immediate():tx.deferred();
  } finally{c.close();}
}
function field(value:unknown,limit:number) {
  if(typeof value!=='string'||value.length>limit||/[\p{Cc}\p{Cs}]/u.test(value))return fail('INVALID_INPUT');
  return value.trim();
}
function metadata(input:Input) {
  keys(input,['visitId','commandId','stage','angle','caption','replaces','reason']);
  const stage=photoStages.find(v=>v===input.stage),angle=photoAngles.find(v=>v===input.angle);
  const replaces=input.replaces==null?null:id(input.replaces),reason=field(input.reason??'',300);
  if(!stage||!angle||!!replaces!==!!reason)return fail('INVALID_INPUT');
  return {visitId:id(input.visitId),commandId:id(input.commandId),stage,angle,caption:field(input.caption??'',300),replaces,reason};
}
const projection=`SELECT p.id,p.stage,p.angle,p.caption,p.created_at at,e.display_name author,p.width,p.height,p.replaces,p.reason
 FROM visit_photos p JOIN employee_accounts e ON e.id=p.actor_id`;
export function galleryAction(settings:DataSettings,instance:string,token:string,input:Input) {
  keys(input,['visitId','offset','history','angle']);
  const offset=input.offset??0,history=input.history??false;
  if(typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0||typeof history!=='boolean')return fail('INVALID_INPUT');
  const angle=input.angle??'all';
  if(angle!=='all'&&!photoAngles.some(a=>a===angle))return fail('INVALID_INPUT');
  return scoped({settings,instance,token},id(input.visitId),false,({db,visit,desk}):VisitGallery=>{
    const args=angle==='all'?[visit.id]:[visit.id,String(angle)];
    const filter=' WHERE p.visit_id=?'+(angle==='all'?'':' AND p.angle=?')+(history?'': ' AND NOT EXISTS (SELECT 1 FROM visit_photos newer WHERE newer.replaces=p.id)');
    const rows=many<VisitPhoto>(db,projection+filter+' ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?',...args,PHOTO_PAGE_SIZE+1,offset);
    const total=one<{n:number}>(db,'SELECT count(*) n FROM visit_photos p'+filter,...args)!.n;
    const services=one(db,'SELECT 1 FROM commercial_acceptances WHERE order_id=?',visit.orderId)?
      (agreedServices(db,visit.orderId).get(visit.itemId)??[]).map(({nameDe,nameRu})=>({nameDe,nameRu})):[];
    const workers=desk?many<{name:string}>(db,`SELECT DISTINCT e.display_name name FROM treatment_events t
      JOIN employee_accounts e ON e.id=t.worker_id WHERE t.root_id=? ORDER BY name`,visit.id).map(p=>p.name):[];
    const quality=one<{kind:VisitGallery['quality']}>(db,'SELECT kind FROM quality_events WHERE root_id=? AND part=0 ORDER BY version DESC LIMIT 1',visit.id)?.kind??null;
    const claims=desk?many<{code:string}>(db,`SELECT c.code FROM aftercare_claims c JOIN pickup_handovers h ON c.handover_id=h.id
      JOIN pickup_tags t ON t.id=h.tag_id WHERE t.root_id=? AND t.part=0 ORDER BY c.id`,visit.id).map(c=>c.code):[];
    const handover=desk?one<{at:number}>(db,`SELECT h.occurred_at at FROM pickup_tags t
      JOIN pickup_handovers h ON h.tag_id=t.id WHERE t.root_id=? AND t.part=0`,visit.id):undefined;
    return {photoReviewDate:handover?photoReviewDay(handover.at):null,photos:rows.slice(0,PHOTO_PAGE_SIZE),more:rows.length>PHOTO_PAGE_SIZE,offset,total,services,workers,quality,claims};
  });
}
function verifyExisting(db:Sqlite,root:string,id:string) {
  const saved=one<FileRecord>(db,'SELECT '+fileColumns+' FROM visit_photos WHERE id=?',id)!;
  for(const variant of ['original','display','thumb'] as const)readPhotoFile(root,saved,variant);
}
export type CameraVisit={assetNumber:string;orderNumber:string;stage:ReturnType<typeof metadata>['stage']};
function savedCommand(db:Sqlite,actor:string,meta:ReturnType<typeof metadata>,root:string,originalHash?:string) {
    const prior=one<{id:string;visitId:string;stage:string;angle:string;caption:string;replaces:string|null;reason:string;hash:string}>(db,
      'SELECT id,visit_id visitId,stage,angle,caption,replaces,reason,original_hash hash FROM visit_photos WHERE actor_id=? AND command_id=?',actor,meta.commandId);
    if(prior) {
      if(prior.visitId!==meta.visitId || prior.stage!==meta.stage || prior.angle!==meta.angle || prior.caption!==meta.caption ||
         prior.replaces!==meta.replaces || prior.reason!==meta.reason || (originalHash!==undefined&&prior.hash!==originalHash))return fail('CONFLICT');
      verifyExisting(db,root,prior.id);
      return {id:prior.id,visitId:meta.visitId,duplicate:true};
    }
    return null;
}
export function checkCameraAccess(settings:DataSettings,instance:string,token:string,visitId:unknown) {
  scoped({settings,instance,token},id(visitId),false,({desk,authorize})=>{
    if(desk)authorize('orders:update');
  });
}

type PhotoSource=Buffer|(()=>Promise<Buffer>)|{capture:(visit:CameraVisit)=>Promise<Buffer>;signal:AbortSignal};
export async function uploadPhoto(settings:DataSettings,instance:string,token:string,input:Input,source:PhotoSource) {
  const meta=metadata(input),runtime={settings,instance,token};
  const root=photoRoot(settings);
  const preflight=scoped(runtime,meta.visitId,false,({desk,authorize,db,visit,actor})=>{
    if(desk)authorize('orders:update');
    if(Buffer.isBuffer(source)||typeof source==='function')return null;
    const saved=savedCommand(db,actor,meta,root);
    const numbers=one<{assetNumber:string;orderNumber:string}>(db,'SELECT a.display_number assetNumber,o.display_number orderNumber FROM assets a,orders o WHERE a.id=? AND o.id=?',visit.assetId,visit.orderId);
    if(!numbers)return fail('NOT_AVAILABLE');
    return {saved,target:{...numbers,stage:meta.stage},signal:source.signal};
  });
  if(preflight?.saved)return preflight.saved;
  const original=Buffer.isBuffer(source)?source:typeof source==='function'?await source():await source.capture(preflight!.target);
  const {files,format,width,height}=await preparePhoto(original);
  const originalHash=digest(original),displayHash=digest(files.display),thumbHash=digest(files.thumb);
  return scoped(runtime,meta.visitId,true,({db,visit,actor})=>{
    preflight?.signal.throwIfAborted();
    const saved=savedCommand(db,actor,meta,root,originalHash);
    if(saved)return saved;
    if(meta.replaces && !one(db,`SELECT 1 FROM visit_photos p WHERE p.id=? AND p.visit_id=? AND p.stage=? AND p.angle=?
      AND NOT EXISTS (SELECT 1 FROM visit_photos n WHERE n.replaces=p.id)`,meta.replaces,visit.id,meta.stage,meta.angle))return fail('CONFLICT');
    const duplicate=one<{id:string;caption:string;replaces:string|null;reason:string;superseded:number}>(db,
      'SELECT p.id,p.caption,p.replaces,p.reason,EXISTS(SELECT 1 FROM visit_photos n WHERE n.replaces=p.id) superseded FROM visit_photos p WHERE p.visit_id=? AND p.stage=? AND p.angle=? AND p.original_hash=?',
      visit.id,meta.stage,meta.angle,originalHash);
    if(duplicate) {
      if(duplicate.superseded || duplicate.caption!==meta.caption || duplicate.replaces!==meta.replaces || duplicate.reason!==meta.reason)return fail('CONFLICT');
      verifyExisting(db,root,duplicate.id);
      return {id:duplicate.id,visitId:visit.id,duplicate:true};
    }
    const seed=digest(actor+'|'+visit.id+'|'+meta.commandId+'|'+originalHash);
    const photoId=[seed.slice(0,8),seed.slice(8,12),seed.slice(12,16),seed.slice(16,20),seed.slice(20,32)].join('-');
    const record:FileRecord={id:photoId,original_hash:originalHash,original_bytes:original.length,display_hash:displayHash,display_bytes:files.display.length,
      thumb_hash:thumbHash,thumb_bytes:files.thumb.length};
    const first=!one(db,'SELECT 1 FROM visit_photos LIMIT 1');
    publishPhoto(root,record,files,first);
    db.prepare(`INSERT INTO visit_photos(id,visit_id,order_id,asset_id,stage,angle,caption,actor_id,created_at,command_id,
      original_hash,original_bytes,original_format,display_hash,display_bytes,thumb_hash,thumb_bytes,width,height,replaces,reason)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(photoId,visit.id,visit.orderId,visit.assetId,meta.stage,meta.angle,meta.caption,actor,Date.now(),
      meta.commandId,originalHash,original.length,format,displayHash,files.display.length,thumbHash,files.thumb.length,width,height,meta.replaces,meta.reason);
    return {id:photoId,visitId:visit.id,duplicate:false};
  });
}
export function photoBytes(settings:DataSettings,instance:string,token:string,input:Input) {
  keys(input,['visitId','photoId','variant']);
  const photoId=id(input.photoId),variant=input.variant;
  if(variant!=='original'&&variant!=='display'&&variant!=='thumb')return fail('INVALID_INPUT');
  return scoped({settings,instance,token},id(input.visitId),false,({db,visit,desk})=>{
    if(variant==='original'&&!desk)return fail('FORBIDDEN');
    const record=one<FileRecord&{original_format:PhotoFormat}>(db,'SELECT '+fileColumns+',original_format FROM visit_photos WHERE visit_id=? AND id=?',visit.id,photoId);
    if(!record)return fail('NOT_AVAILABLE');
    const bytes=readPhotoFile(photoRoot(settings),record,variant as Variant);
    const format=variant==='original'?record.original_format:'jpeg';
    return {bytes,format,filename:'ReSchuhe-'+photoId+'.'+(format==='jpeg'?'jpg':format)};
  });
}
