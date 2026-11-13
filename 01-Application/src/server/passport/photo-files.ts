import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { assertPrivateAccessDirectory, assertPrivateAccessFile } from '../config/data-environment';
import { assertNoSymbolicLinks, resolveStoragePath } from '../storage/storage-paths';
import type { DataSettings } from '../config/data-settings';

export const variants = ['original','display','thumb'] as const;
export type Variant = typeof variants[number];
export type FileRecord = {id:string} & Record<`${Variant}_hash`,string> & Record<`${Variant}_bytes`,number>;
export const fileColumns='id,original_hash,original_bytes,display_hash,display_bytes,thumb_hash,thumb_bytes';
const names={original:'original.bin',display:'view.jpg',thumb:'thumb.jpg'} as const;
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
export class PhotoFileError extends Error { readonly code='PHOTO_UNAVAILABLE'; }
export const photoRoot=(settings:DataSettings)=>resolveStoragePath(settings,'VisitPhotos');
export function privateDirectory(dir:string,create=false) {
  assertNoSymbolicLinks(dir);
  if(create) {
    try { fs.mkdirSync(dir,{mode:0o700}); } catch(e) { if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e; }
  }
  assertPrivateAccessDirectory(dir);
}
function syncDirectory(dir:string) {
  const fd=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
  try {fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
}
function folder(root:string,id:string) {
  if(!idPattern.test(id))throw new PhotoFileError();
  return path.join(root,id);
}
function verifiedBytes(dir:string,record:FileRecord,type:Variant) {
  // Runtime data is outside the application and must never enter the deployment trace.
  const file=path.join(/* turbopackIgnore: true */ dir,names[type]);
  assertPrivateAccessDirectory(dir);assertPrivateAccessFile(file);
  const fd=fs.openSync(/* turbopackIgnore: true */ file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    const stat=fs.fstatSync(fd),size=record[`${type}_bytes` as const];
    if(typeof size!=='number'||size<=0||size>20971520||stat.size!==size||!stat.isFile()||stat.nlink!==1)throw new PhotoFileError();
    const bytes=fs.readFileSync(fd);
    if(bytes.length!==size)throw new PhotoFileError();
    if(digest(bytes)!==record[`${type}_hash` as const])throw new PhotoFileError();
    return bytes;
  } finally {fs.closeSync(fd);}
}
export function readPhotoFile(root:string,record:FileRecord,type:Variant) {
  try {privateDirectory(root);return verifiedBytes(folder(root,record.id),record,type);}
  catch {throw new PhotoFileError();}
}
function writeFile(dir:string,name:string,bytes:Buffer) {
  const fd=fs.openSync(path.join(dir,name),'wx',0o600);
  try {fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
}
/** Called under the dataset write lock. A retried command can finish an interrupted publication. */
export function publishPhoto(root:string,record:FileRecord,files:Record<Variant,Buffer>,allowNewRoot:boolean) {
  try {
    privateDirectory(root,allowNewRoot);
    const dest=folder(root,record.id),staging=path.join(root,'.pending-'+record.id);
    if(fs.existsSync(dest)) {
      for(const variant of variants)verifiedBytes(dest,record,variant);
      return;
    }
    privateDirectory(staging,true);
    for(const [type,name] of Object.entries(names) as [Variant,string][]) {
      const part=path.join(staging,name);
      if(fs.existsSync(part)) {
        // Only this command owns its private staging area. Staged files have never been served.
        assertPrivateAccessFile(part);fs.unlinkSync(part);
      }
      writeFile(staging,name,files[type]);
      verifiedBytes(staging,record,type);
    }
    syncDirectory(staging);fs.renameSync(staging,dest);syncDirectory(root);
  } catch {throw new PhotoFileError();}
}
/** The immutable SQLite snapshot lists precisely which files belong to this backup. */
export function copySnapshotPhotos(snapshot:string,source:string,destination:string) {
  const db=new Database(snapshot,{readonly:true,fileMustExist:true});
  let photos=0;
  try {
    if(Number(db.pragma('user_version',{simple:true})) < 14)return 0;
    const rows=db.prepare<[],FileRecord>('SELECT '+fileColumns+' FROM visit_photos ORDER BY id');
    for(const row of rows.iterate()) {
      const files={original:readPhotoFile(source,row,'original'),display:readPhotoFile(source,row,'display'),thumb:readPhotoFile(source,row,'thumb')};
      publishPhoto(destination,row,files,true);
      photos++;
    }
    return photos;
  } finally {db.close();}
}
