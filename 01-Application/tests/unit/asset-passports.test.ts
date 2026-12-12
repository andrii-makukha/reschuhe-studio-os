import { privacyAction } from '../../src/server/passport/privacy-service';
import { reviewedShelves } from '../support/intake-shelves';
import { ensureTestShelf } from '../support/intake-shelf-fixture';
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
import { photoRoot,copySnapshotPhotos,readPhotoFile,publishPhoto,digest,type FileRecord } from '../../src/server/passport/photo-files';
import { galleryAction,photoBytes,uploadPhoto } from '../../src/server/passport/service';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { openDatabase } from '../../src/server/database/database-connection';
import { migrateToTimesheetVersion, migrateToPassportVersion } from '../../src/server/database/application-migrations';
import { upgradeProcessing } from '../../scripts/upgrade-processing';
import { seedVersionThreeStorage } from '../support/pricing-storage-fixture';
import { importDevicePhoto, DeviceImportError, pickUsbOriginal } from '../../src/server/passport/usb-import';
import { readPhotoBody } from '../../src/server/passport/upload-body';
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
  orders.addItem(token,{id:d.orderId,expectedVersion:d.version,mode:'new',unit:'pair',quantity:1,category:'Schuh',description:'TEST',conditionNote:'TEST intake inspection',commandId:randomUUID()});
  const review=orders.reviewOrder(token,{id:d.orderId});
  orders.registerOrder(token,{id:d.orderId,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,intakeShelves:reviewedShelves(review,ensureTestShelf(s,instance,token)),commandId:randomUUID()});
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
    const c=openDatabase(old.settings);try{
      expect(c.sqlite.prepare('SELECT version,checksum FROM schema_migrations WHERE version<=13 ORDER BY version').all()).toEqual(sums);
      expect(c.sqlite.prepare('SELECT count(*) n FROM visit_photos').get()).toEqual({n:0});
      expect(c.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    }finally{c.close();}
    expect(await upgradeProcessing(old.settings,'test',13)).toMatchObject({schemaAfter:14,result:'existing'});
  }finally{old.cleanup();}
});

const cameraFile=(name:string)=>fs.readFileSync(path.resolve('tests/fixtures/passport',name+'.heic'));
it('preserves the Apple-encoded HEIC and rotates the ordinary JPEG copies before stripping camera metadata',async()=>{
  const {upload,read,list}=await setup();
  const original=cameraFile('portrait'),photo=await upload(original);
  expect(read(photo.id)).toMatchObject({format:'heic',filename:'ReSchuhe-'+photo.id+'.heic'});
  expect(read(photo.id).bytes).toEqual(original);
  expect(list().photos[0]).toMatchObject({width:40,height:64});
  for(const variant of ['thumb','display']){
    const copy=sharp(read(photo.id,variant).bytes),meta=await copy.metadata();
    expect(meta).toMatchObject({format:'jpeg',width:40,height:64});
    expect(meta.exif).toBeUndefined();expect(meta.xmp).toBeUndefined();expect(meta.orientation).toBeUndefined();
    const pixels=await copy.raw().toBuffer(),top=3*(5*40+20),bottom=3*(58*40+20);
    expect(pixels[top]!-pixels[top+1]!).toBeGreaterThan(80);
    expect(pixels[bottom]!).toBeLessThan(60);
  }
});
it('accepts camera MIME aliases and rejects incomplete, oversized, animated or other-codec files without writing a gallery entry',async()=>{
  const {input,list,upload,s}=await setup();
  const original=cameraFile('first-before');
  for(const mime of ['image/heic','image/heif','application/octet-stream']){
    const req=new Request('http://localhost',{method:'POST',headers:{'content-type':mime,'x-visit-id':input.visitId,
      'x-command-id':input.commandId,'x-photo-details':encodeURIComponent(JSON.stringify({stage:'before',angle:'overall'}))}});
    expect((await readPhotoBody(req)).input).toEqual(input);
  }
  const largeHeader=Buffer.alloc(16);
  largeHeader.writeUInt32BE(1);largeHeader.write('ftyp',4);largeHeader.writeBigUInt64BE(BigInt(original.readUInt32BE(0)+8),8);
  // Brand detection accepts extended BMFF headers; actual decoding still verifies their item offsets.
  const {hasHeicBrand}=await import('../../src/server/passport/heic');
  expect(hasHeicBrand(Buffer.concat([largeHeader,original.subarray(8)]))).toBe(true);
  const sequence=Buffer.from(original);sequence.write('msf1',8);
  const avif=await sharp({create:{width:8,height:8,channels:3,background:'#3b2115'}}).avif().toBuffer();
  const oversized=Buffer.from(original);
  for(let i=oversized.indexOf('ispe');i>=0;i=oversized.indexOf('ispe',i+4))
    oversized.writeUInt32BE(1000000,i+8);
  for(const bytes of [avif,sequence,original.subarray(0,original.length/2),oversized]){
    await expect(upload(bytes)).rejects.toMatchObject({code:'INVALID_PHOTO'});
  }
  expect(list().total).toBe(0);expect(fs.existsSync(photoRoot(s))).toBe(false);
});
it('distinguishes an expired native picking window from employee cancellation',async()=>{
  const active=new AbortController().signal;
  await expect(pickUsbOriginal('de',active,AbortSignal.timeout(10))).rejects.toMatchObject({code:'DEVICE_TIMEOUT'});
  await expect(pickUsbOriginal('ru',AbortSignal.abort(),active)).rejects.toMatchObject({code:'DEVICE_CANCELLED'});
});
it('takes only the selected USB original, validates the visit before opening the picker, and handles cancellation and competing pickers',async()=>{
  const {s,input,token,list,read}=await setup(),signal=new AbortController().signal;
  const original=cameraFile('first-before'),fields={...input,locale:'ru'};
  let selections=0;
  const pick=async()=>{selections++;return original;};
  await expect(importDevicePhoto(s,instance,token,{...fields,visitId:randomUUID()},signal,pick)).rejects.toMatchObject({code:'NOT_AVAILABLE'});
  expect(selections).toBe(0);
  await expect(importDevicePhoto(s,instance,token,fields,signal,async()=>{throw new DeviceImportError('DEVICE_CANCELLED');})).rejects.toMatchObject({code:'DEVICE_CANCELLED'});
  await expect(importDevicePhoto(s,instance,token,fields,signal,async()=>Buffer.from('Not a camera photo'))).rejects.toMatchObject({code:'INVALID_PHOTO'});
  const cancelled=new AbortController();
  await expect(importDevicePhoto(s,instance,token,fields,cancelled.signal,async()=>{cancelled.abort();return original;})).rejects.toMatchObject({code:'DEVICE_CANCELLED'});
  expect(list().total).toBe(0);
  let finish!: (bytes:Buffer)=>void;
  const pending=new Promise<Buffer>(resolve=>{finish=resolve;});
  const first=importDevicePhoto(s,instance,token,fields,signal,()=>pending);
  await expect(importDevicePhoto(s,instance,token,fields,signal,pick)).rejects.toMatchObject({code:'DEVICE_BUSY'});
  finish(original);
  const row=await first;
  expect(list().total).toBe(1);expect(read(row.id).bytes).toEqual(original);
  expect(await importDevicePhoto(s,instance,token,fields,signal,pick)).toMatchObject({id:row.id,duplicate:true});
});
it('migrates existing v14 photo versions byte for byte, including the earlier image and its replacement',async()=>{
  const old=createAccessTestRoot({schemaVersion:3});
  try {
    const source=await seedVersionThreeStorage(old.settings);
    migrateToPassportVersion(old.settings);
    const a=randomUUID(),b=randomUUID(),root=photoRoot(old.settings);
    const bytes=[0,1].map(n=>fs.readFileSync(path.resolve('tests/fixtures/passport',n?'first-after.jpg':'first-before.jpg')));
    const db=openDatabase(old.settings);
    let expected:unknown[];
    try {
      for(const [i,original] of bytes.entries()){
        const {files,format,width,height}=await preparePhoto(original),id=i?b:a;
        const record={id,original_hash:digest(original),original_bytes:original.length,display_hash:digest(files.display),display_bytes:files.display.length,
          thumb_hash:digest(files.thumb),thumb_bytes:files.thumb.length};
        publishPhoto(root,record,files,i===0);
        db.sqlite.prepare('INSERT INTO visit_photos VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
          id,source.lotId,source.individualOrderId,source.assetId,'before','overall','TEST',source.actorId,Date.now(),randomUUID(),record.original_hash,
          record.original_bytes,format,record.display_hash,record.display_bytes,record.thumb_hash,record.thumb_bytes,width,height,i?a:null,i?'TEST replacement':'');
      }
      expected=db.sqlite.prepare('SELECT * FROM visit_photos ORDER BY id').all();
    } finally{db.close();}
    const report=await upgradeProcessing(old.settings,'test',14);
    expect(report).toMatchObject({schemaBefore:14,schemaAfter:15,preservedTables:53,previousRowsPreserved:true,restoredBackup:true,foreignKeyViolations:0});
    const current=openDatabase(old.settings);
    try {
      const all=current.sqlite.prepare<[],FileRecord>('SELECT * FROM visit_photos ORDER BY id').all();
      expect(all).toEqual(expected);
      for(const row of all)expect(readPhotoFile(root,row,'original')).toEqual(bytes[row.id===b?1:0]);
      expect(current.sqlite.prepare('PRAGMA foreign_key_list(visit_photos)').all()).toContainEqual(expect.objectContaining({table:'visit_photos',from:'replaces'}));
      expect(()=>current.sqlite.exec('DELETE FROM visit_photos')).toThrow('IMMUTABLE');
    } finally{current.close();}
    expect(await upgradeProcessing(old.settings,'test',14)).toMatchObject({result:'existing',schemaAfter:15});
    const inspected=await upgradeProcessing(old.settings,'test',15);
    expect(inspected).toMatchObject({schemaBefore:15,schemaAfter:16,previousRowsPreserved:true,restoredBackup:true,foreignKeyViolations:0});
    expect(await upgradeProcessing(old.settings,'test',15)).toMatchObject({result:'existing',schemaAfter:16});
    const legacy=openDatabase(old.settings);
    try {
      legacy.sqlite.prepare("UPDATE order_items SET defect_zone='toe',defect_side='left' WHERE id=?").run(source.draftItemId);
    } finally {legacy.close();}
    const typed=await upgradeProcessing(old.settings,'test',16);
    expect(typed).toMatchObject({schemaBefore:16,schemaAfter:17,previousRowsPreserved:true,restoredBackup:true,preservedTables:53});
    expect(await upgradeProcessing(old.settings,'test',16)).toMatchObject({result:'existing',schemaAfter:17});
    expect(await upgradeProcessing(old.settings,'test',17)).toMatchObject({schemaAfter:18,preservedTables:54,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',18)).toMatchObject({schemaAfter:19,preservedTables:57,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',18)).toMatchObject({schemaAfter:19,result:'existing'});
    expect(await upgradeProcessing(old.settings,'test',19)).toMatchObject({schemaAfter:20,preservedTables:58,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',19)).toMatchObject({schemaAfter:20,result:'existing'});
    expect(await upgradeProcessing(old.settings,'test',20)).toMatchObject({schemaAfter:21,preservedTables:59,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',20)).toMatchObject({result:'existing',schemaAfter:21});
    expect(await upgradeProcessing(old.settings,'test',21)).toMatchObject({schemaAfter:22,preservedTables:62,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',21)).toMatchObject({result:'existing',schemaAfter:22});
    expect(await upgradeProcessing(old.settings,'test',22)).toMatchObject({schemaAfter:23,preservedTables:65,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',22)).toMatchObject({result:'existing',schemaAfter:23});
    expect(await upgradeProcessing(old.settings,'test',23)).toMatchObject({schemaAfter:24,preservedTables:66,previousRowsPreserved:true,restoredBackup:true});
    expect(await upgradeProcessing(old.settings,'test',23)).toMatchObject({result:'existing',schemaAfter:24});
    expect(await upgradeProcessing(old.settings,'test',24)).toMatchObject({schemaAfter:25,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',25)).toMatchObject({schemaAfter:26,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',26)).toMatchObject({schemaAfter:27,restoredBackup:true,preservedTables:71,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',27)).toMatchObject({schemaAfter:28,restoredBackup:true,preservedTables:72,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',28)).toMatchObject({schemaAfter:29,restoredBackup:true,preservedTables:72,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',29)).toMatchObject({schemaAfter:30,restoredBackup:true,preservedTables:74,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',30)).toMatchObject({schemaAfter:31,restoredBackup:true,preservedTables:78,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',31)).toMatchObject({schemaAfter:32,restoredBackup:true,preservedTables:80,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',31)).toMatchObject({result:'existing',schemaAfter:32});
    expect(await upgradeProcessing(old.settings,'test',32)).toMatchObject({schemaAfter:33,restoredBackup:true,preservedTables:82,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',32)).toMatchObject({result:'existing',schemaAfter:33});
    expect(await upgradeProcessing(old.settings,'test',33)).toMatchObject({schemaAfter:34,restoredBackup:true,preservedTables:83,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',33)).toMatchObject({result:'existing',schemaAfter:34});
    expect(await upgradeProcessing(old.settings,'test',34)).toMatchObject({schemaAfter:35,restoredBackup:true,preservedTables:84,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',34)).toMatchObject({result:'existing',schemaAfter:35});
    expect(await upgradeProcessing(old.settings,'test',35)).toMatchObject({schemaAfter:36,restoredBackup:true,preservedTables:85,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',35)).toMatchObject({result:'existing',schemaAfter:36});
    expect(await upgradeProcessing(old.settings,'test',36)).toMatchObject({schemaAfter:37,restoredBackup:true,preservedTables:87,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',36)).toMatchObject({result:'existing',schemaAfter:37});
    expect(await upgradeProcessing(old.settings,'test',37)).toMatchObject({schemaAfter:38,restoredBackup:true,preservedTables:88,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',37)).toMatchObject({result:'existing',schemaAfter:38});
    expect(await upgradeProcessing(old.settings,'test',38)).toMatchObject({schemaAfter:39,restoredBackup:true,preservedTables:89,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',38)).toMatchObject({result:'existing',schemaAfter:39});
    expect(await upgradeProcessing(old.settings,'test',39)).toMatchObject({schemaAfter:40,restoredBackup:true,preservedTables:90,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',39)).toMatchObject({result:'existing',schemaAfter:40});
    expect(await upgradeProcessing(old.settings,'test',40)).toMatchObject({schemaAfter:41,restoredBackup:true,preservedTables:92,previousRowsPreserved:true});
    expect(await upgradeProcessing(old.settings,'test',40)).toMatchObject({result:'existing',schemaAfter:41});
    const upgraded=openAccessDatabase(old.settings);
    try {
      expect(upgraded.sqlite.prepare('SELECT count(*) n FROM work_reviews').get()).toEqual({n:0});
      expect(upgraded.sqlite.prepare('SELECT count(*) n FROM visit_defects').get()).toEqual({n:0});
      expect(upgraded.sqlite.prepare('SELECT defect_zone,defect_side FROM order_items WHERE id=?').get(source.draftItemId))
        .toEqual({defect_zone:'toe',defect_side:'left'});
    } finally {upgraded.close();}
  } finally{old.cleanup();}
});
it('rechecks the employee session after device selection before saving any photograph',async()=>{
  const {s,input,token,list}=await setup(),auth=createStaffAccess(s,{runtimeInstanceId:instance});
  const controller=new AbortController();
  const pending=importDevicePhoto(s,instance,token,{...input,locale:'de'},controller.signal,async()=>{
    await auth.logout(token);
    return cameraFile('first-after');
  });
  await expect(pending).rejects.toMatchObject({code:'UNAUTHENTICATED'});
  expect(()=>list()).toThrow();
  const db=openAccessDatabase(s);
  try {expect(db.sqlite.prepare('SELECT count(*) n FROM visit_photos').get()).toEqual({n:0});} finally{db.close();}
  expect(fs.existsSync(photoRoot(s))).toBe(false);
});

it('freezes the visit photo list, retries the same decision and preserves the files after a retention decision',async()=>{
  const {s,upload,input,token,read,bytes}=await setup();
  const request=(payload:Record<string,unknown>)=>privacyAction(s,instance,token,{visitId:input.visitId,...payload});
  const open={action:'open',commandId:randomUUID()};
  expect(()=>request(open)).toThrow('NOT_AVAILABLE');
  const photo=await upload();
  expect(request(open)).toEqual({id:open.commandId});
  await upload(bytes,{commandId:randomUUID(),stage:'after'});
  expect(request({action:'list'})).toMatchObject([{photos:[{id:photo.id}]}]);
  const decision={action:'decide',decision:'retain',reason:'TEST evidence',version:0,commandId:randomUUID(),requestId:open.commandId};
  expect(request(decision)).toEqual({id:open.commandId});
  expect(request(decision)).toEqual({id:open.commandId});
  expect(()=>request({...decision,reason:'Different'})).toThrow('CONFLICT');
  expect(()=>request({...decision,commandId:randomUUID(),version:1})).toThrow('CONFLICT');
  expect(read(photo.id).bytes).toEqual(bytes);
});
