import { randomBytes,randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach,beforeEach,expect,it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { createOrderWorkspace } from '../../src/server/order-workspace/order-service';
import { createCustomerWorkspace } from '../../src/server/customer-workspace/customer-service';
import { backupApplicationDatabase } from '../../src/server/database/access-backup';
import { photoRoot,copySnapshotPhotos,readPhotoFile,type FileRecord } from '../../src/server/passport/photo-files';
import { galleryAction,photoBytes,uploadPhoto } from '../../src/server/passport/service';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { openDatabase } from '../../src/server/database/database-connection';
import { migrateToTimesheetVersion } from '../../src/server/database/application-migrations';
import { upgradeProcessing } from '../../scripts/upgrade-processing';
import { seedVersionThreeStorage } from '../support/pricing-storage-fixture';
import { preparePhoto } from '../../src/server/passport/photo-image';

const instance=randomUUID();
let fixture:ReturnType<typeof createAccessTestRoot>;
beforeEach(()=>{fixture=createAccessTestRoot();});afterEach(()=>fixture.cleanup());
async function setup() {
  const s=fixture.settings,options={runtimeInstanceId:instance},auth=createStaffAccess(s,options);
  const password=randomBytes(24).toString('hex');
  await auth.bootstrapAdministrator({login:'chief',password,displayName:'TEST Leitung',locale:'de',roles:['Admin','Management']});
  const {token}=await auth.login({login:'chief',password});
  const c=createCustomerWorkspace(s,options).createPrivateCustomer(token,{displayName:'TEST Kundenkarte',commandId:randomUUID()});
  const orders=createOrderWorkspace(s,options);
  const d=orders.createDraft(token,{kind:'B2C',accountId:c.accountId,commandId:randomUUID()});
  orders.addItem(token,{id:d.orderId,expectedVersion:d.version,mode:'new',unit:'pair',quantity:1,category:'Schuh',description:'TEST',commandId:randomUUID()});
  const review=orders.reviewOrder(token,{id:d.orderId});
  orders.registerOrder(token,{id:d.orderId,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,commandId:randomUUID()});
  const asset=orders.getOrder(token,{id:d.orderId}).items[0]!;
  const visit=orders.assetHistory(token,{id:asset.assetId!,accountId:c.accountId,kind:'B2C'}).items[0]!;
  const input={visitId:visit.visitId,commandId:randomUUID(),stage:'before',angle:'overall'};
  const bytes=await sharp({create:{width:100,height:64,channels:3,background:'#276149'}}).withMetadata({orientation:6}).jpeg().toBuffer();
  const upload=(file:Buffer=bytes,fields:Record<string,unknown>={})=>uploadPhoto(s,instance,token,{...input,...fields},file);
  const list=()=>galleryAction(s,instance,token,{visitId:visit.visitId});
  const read=(photoId:string,variant='original')=>photoBytes(s,instance,token,{visitId:visit.visitId,photoId,variant});
  return {s,bytes,input,upload,list,read,token,visit};
}
it('keeps the exact camera original, a rotated metadata-free working image and thumbnail outside public storage',async()=>{
  const {s,upload,bytes,read,list}=await setup();
  const photo=await upload(),root=photoRoot(s),dir=path.join(root,photo.id);
  expect(read(photo.id).bytes).toEqual(bytes);expect(list().photos[0]).toMatchObject({width:64,height:100,stage:'before',angle:'overall'});
  for(const v of ['display','thumb']){
    const meta=await sharp(read(photo.id,v).bytes).metadata();
    expect(meta).toMatchObject({format:'jpeg',width:64,height:100});expect(meta.exif).toBeUndefined();expect(meta.orientation).toBeUndefined();
  }
  expect(fs.statSync(root).mode&0o777).toBe(0o700);
  expect(fs.readdirSync(dir).sort()).toEqual(['original.bin','thumb.jpg','view.jpg']);
  for(const file of fs.readdirSync(dir))expect(fs.statSync(path.join(dir,file)).mode&0o777).toBe(0o600);
  expect(fs.existsSync(path.join(s.applicationRoot,'public','VisitPhotos'))).toBe(false);
});
it('refuses a missing disk or altered bytes and restores all three private files from the immutable snapshot',async()=>{
  const {s,input,upload,read,bytes,list}=await setup(),p=await upload();
  const backup=await backupApplicationDatabase(s);expect(backup.photoCount).toBe(1);
  const archivedRoot=backup.backupPath+'.photos',root=photoRoot(s),off=root+'-disconnected';
  fs.renameSync(root,off);
  expect(()=>read(p.id)).toThrow();
  await expect(upload()).rejects.toMatchObject({code:'PHOTO_UNAVAILABLE'});
  await expect(upload(bytes,{commandId:randomUUID(),stage:'after'})).rejects.toMatchObject({code:'PHOTO_UNAVAILABLE'});
  expect(fs.existsSync(root)).toBe(false);expect(list().total).toBe(1);
  expect(copySnapshotPhotos(backup.backupPath,archivedRoot,root)).toBe(1);
  expect(read(p.id).bytes).toEqual(bytes);
  const thumb=path.join(root,p.id,'thumb.jpg'),clean=fs.readFileSync(thumb);
  fs.writeFileSync(thumb,Buffer.alloc(clean.length));
  expect(()=>read(p.id,'thumb')).toThrow();
  await expect(backupApplicationDatabase(s)).rejects.toThrow();
  fs.writeFileSync(thumb,clean);
  const db=openAccessDatabase(s);try{
    const row=db.sqlite.prepare('SELECT * FROM visit_photos WHERE visit_id=?').get(input.visitId) as FileRecord;
    expect(readPhotoFile(archivedRoot,row,'thumb')).toEqual(clean);
    expect(()=>db.sqlite.exec("UPDATE visit_photos SET caption='other'")).toThrow('IMMUTABLE');
  }finally{db.close();}
});
it('repairs interrupted staging and refuses to read or publish through links',async()=>{
  const {s,upload,read,input,list,bytes}=await setup(),p=await upload();
  const root=photoRoot(s),dir=path.join(root,p.id);
  const file=path.join(dir,'original.bin');
  const outside=path.join(fixture.root,'only-test');fs.renameSync(file,outside);fs.symlinkSync(outside,file);
  expect(()=>read(p.id)).toThrow();expect(fs.readFileSync(outside)).toEqual(bytes);
  fs.unlinkSync(file);fs.renameSync(outside,file);
  const {digest}=await import('../../src/server/passport/photo-files');
  const db=openAccessDatabase(s);
  const actor=(db.sqlite.prepare('SELECT actor_id actor FROM visit_photos WHERE id=?').get(p.id) as {actor:string}).actor;
  db.close();
  const cmd=randomUUID(),seed=digest(actor+'|'+input.visitId+'|'+cmd+'|'+digest(bytes)),dest=[seed.slice(0,8),seed.slice(8,12),seed.slice(12,16),seed.slice(16,20),seed.slice(20,32)].join('-');
  const staging=path.join(root,'.pending-'+dest);fs.mkdirSync(staging,{mode:0o700});fs.writeFileSync(path.join(staging,'original.bin'),bytes.subarray(0,5),{mode:0o600});
  expect(list().total).toBe(1);const result=await upload(bytes,{stage:'after',commandId:cmd});expect(result.id).toBe(dest);
  expect(read(dest).bytes).toEqual(bytes);expect(fs.existsSync(staging)).toBe(false);
});
it('opens no writes on an unsupported or truncated input and scopes each operation before consuming upload bytes',async()=>{
  const {s,input,upload,list,token}=await setup();let read=false;
  await expect(uploadPhoto(s,instance,token,{...input,visitId:randomUUID()},async()=>{read=true;return Buffer.alloc(100);})).rejects.toThrow('NOT_AVAILABLE');
  expect(read).toBe(false);
  for(const data of [Buffer.from('TEST'),Buffer.from([255,216,255,0,0])])await expect(upload(data)).rejects.toMatchObject({code:'INVALID_PHOTO'});
  const png=await sharp({create:{width:8,height:8,channels:3,background:'#453322'}}).webp().toBuffer();
  expect((await preparePhoto(png)).format).toBe('webp');
  expect(list().photos).toEqual([]);expect(fs.existsSync(photoRoot(s))).toBe(false);
});
it('upgrades a populated v13 without inventing photos and preserves all earlier tables and immutable checksums',async()=>{
  const old=createAccessTestRoot({schemaVersion:3});
  try{
    await seedVersionThreeStorage(old.settings);migrateToTimesheetVersion(old.settings);
    const previous=openDatabase(old.settings);
    const sums=previous.sqlite.prepare('SELECT version,checksum FROM schema_migrations ORDER BY version').all();previous.close();
    expect(await upgradeProcessing(old.settings,'test',13)).toMatchObject({schemaBefore:13,schemaAfter:14,previousRowsPreserved:true,preservedTables:52,restoredBackup:true});
    const c=openAccessDatabase(old.settings);try{
      expect(c.sqlite.prepare('SELECT version,checksum FROM schema_migrations WHERE version<=13 ORDER BY version').all()).toEqual(sums);
      expect(c.sqlite.prepare('SELECT count(*) n FROM visit_photos').get()).toEqual({n:0});
      expect(c.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    }finally{c.close();}
    expect(await upgradeProcessing(old.settings,'test',13)).toMatchObject({schemaAfter:14,result:'existing'});
  }finally{old.cleanup();}
});
