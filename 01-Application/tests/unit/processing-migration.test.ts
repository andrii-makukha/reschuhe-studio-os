import {expect,it} from 'vitest';
import {upgradeProcessing} from '../../scripts/upgrade-processing';
import {migrateToPricingVersion,migrateToResponsibilityVersion} from '../../src/server/database/application-migrations';
import {createAccessTestRoot} from '../support/access-test-root';
import {seedVersionThreeStorage} from '../support/pricing-storage-fixture';
import {openReadonlyAccessDatabase} from '../../src/server/database/access-database';
import {openDatabase} from '../../src/server/database/database-connection';
it('07.2 explicitly upgrades a populated v4 after a restored backup without inventing work or repeating migration',async()=>{
 const f=createAccessTestRoot({schemaVersion:3});
 try{
  await seedVersionThreeStorage(f.settings);migrateToPricingVersion(f.settings);

  expect(()=>openReadonlyAccessDatabase(f.settings)).toThrow();
  const report=await upgradeProcessing(f.settings,'test');
  expect(report).toMatchObject({schemaBefore:4,schemaAfter:5,restoredBackup:true,preservedTables:35,previousRowsPreserved:true,foreignKeyViolations:0});
  const c=openDatabase(f.settings);try{expect(c.sqlite.prepare('SELECT COUNT(*) n FROM processing_events').get()).toEqual({n:0});}finally{c.close();}
  expect(await upgradeProcessing(f.settings,'test')).toEqual({schemaBefore:5,schemaAfter:5,result:'existing'});
 }finally{f.cleanup();}
});

it('07.3 restores a schema-five backup, preserves prior tables and starts without fabricated treatment time',async()=>{
 const f=createAccessTestRoot({schemaVersion:3});
 try{
  await seedVersionThreeStorage(f.settings);migrateToResponsibilityVersion(f.settings);
  expect(()=>openReadonlyAccessDatabase(f.settings)).toThrow();
  const report=await upgradeProcessing(f.settings,'test',5);
  expect(report).toMatchObject({schemaBefore:5,schemaAfter:6,restoredBackup:true,preservedTables:36,previousRowsPreserved:true,foreignKeyViolations:0});
  const c=openDatabase(f.settings);
  try{expect(c.sqlite.prepare('SELECT COUNT(*) n FROM treatment_events').get()).toEqual({n:0});}finally{c.close();}
  expect(await upgradeProcessing(f.settings,'test',5)).toEqual({schemaBefore:6,schemaAfter:6,result:'existing'});
 }finally{f.cleanup();}
});

it('07.4 upgrades a populated intake from v6, restores the v6 backup and does not fabricate reviews',async()=>{
 const f=createAccessTestRoot({schemaVersion:3});
 try{
  await seedVersionThreeStorage(f.settings);
  const {migrateToTreatmentVersion}=await import('../../src/server/database/application-migrations');
  migrateToTreatmentVersion(f.settings);
  expect(()=>openReadonlyAccessDatabase(f.settings)).toThrow();
  expect(await upgradeProcessing(f.settings,'test',6)).toMatchObject({schemaBefore:6,schemaAfter:7,previousRowsPreserved:true,preservedTables:37,restoredBackup:true,foreignKeyViolations:0});
  const c=openDatabase(f.settings);
  try{expect(c.sqlite.prepare('SELECT COUNT(*) n FROM quality_events').get()).toEqual({n:0});}finally{c.close();}
  expect(await upgradeProcessing(f.settings,'test',6)).toMatchObject({schemaBefore:7,schemaAfter:7,result:'existing'});
 }finally{f.cleanup();}
});

it('08 adds permanent tags to existing visits and leaves shelf and handover history empty',async()=>{
 const fixture=createAccessTestRoot({schemaVersion:3});
 try{
  const source=await seedVersionThreeStorage(fixture.settings);
  const {migrateToQualityVersion}=await import('../../src/server/database/application-migrations');
  migrateToQualityVersion(fixture.settings);
  expect(()=>openReadonlyAccessDatabase(fixture.settings)).toThrow();
  const report=await upgradeProcessing(fixture.settings,'test',7);
  expect(report).toMatchObject({schemaBefore:7,schemaAfter:8,restoredBackup:true,preservedTables:38,previousRowsPreserved:true,foreignKeyViolations:0});
  const c=openDatabase(fixture.settings);
  try{
   expect(c.sqlite.prepare('SELECT count(*) n FROM pickup_tags').get()).toEqual({n:2});
   expect(c.sqlite.prepare('SELECT code FROM pickup_tags WHERE root_id=?').get(source.lotId)).toMatchObject({code:expect.stringMatching(/^T-\d{6}-\d{2}$/)});
   for(const table of ['pickup_locations','pickup_placements','pickup_handovers','pickup_commands'])expect(c.sqlite.prepare('SELECT count(*) n FROM '+table).get()).toEqual({n:0});
  }finally{c.close();}
  expect(await upgradeProcessing(fixture.settings,'test',7)).toEqual({schemaBefore:8,schemaAfter:8,result:'existing'});
 }finally{fixture.cleanup();}
});

it('09 preserves the old tag/asset relations while adding empty aftercare journals to a populated v8',async()=>{
 const fixture=createAccessTestRoot({schemaVersion:3});
 try{
  const source=await seedVersionThreeStorage(fixture.settings);
  const {migrateToPickupVersion}=await import('../../src/server/database/application-migrations');
  migrateToPickupVersion(fixture.settings);
  expect(()=>openReadonlyAccessDatabase(fixture.settings)).toThrow();
  const report=await upgradeProcessing(fixture.settings,'test',8);
  expect(report).toMatchObject({schemaBefore:8,schemaAfter:9,restoredBackup:true,preservedTables:43,previousRowsPreserved:true,foreignKeyViolations:0});
  const connection=openDatabase(fixture.settings);
  try{
   expect(connection.sqlite.prepare('SELECT code FROM pickup_tags WHERE root_id=?').get(source.lotId)).toMatchObject({code:expect.stringMatching(/^T-/)});
   for(const table of ['aftercare_claims','aftercare_decisions','return_visits'])expect(connection.sqlite.prepare('SELECT count(*) n FROM '+table).get()).toEqual({n:0});
  }finally{connection.close();}
  expect(await upgradeProcessing(fixture.settings,'test',8)).toEqual({schemaBefore:9,schemaAfter:9,result:'existing'});
 }finally{fixture.cleanup();}
});

it('10 verifies a restorable v9 backup, keeps all prior tables and does not invent staff attendance',async()=>{
 const f=createAccessTestRoot({schemaVersion:3});
 try{
  const source=await seedVersionThreeStorage(f.settings);
  const {migrateToAftercareVersion}=await import('../../src/server/database/application-migrations');
  migrateToAftercareVersion(f.settings);
  expect(()=>openReadonlyAccessDatabase(f.settings)).toThrow();
  expect(await upgradeProcessing(f.settings,'test',9)).toMatchObject({schemaBefore:9,schemaAfter:10,restoredBackup:true,preservedTables:46,previousRowsPreserved:true,foreignKeyViolations:0});
  const c=openDatabase(f.settings);
  try{
   expect(c.sqlite.prepare('SELECT count(*) n FROM shift_events').get()).toEqual({n:0});
   expect(c.sqlite.prepare('SELECT code FROM pickup_tags WHERE root_id=?').get(source.lotId)).toMatchObject({code:expect.stringMatching(/^T-/)});
  }finally{c.close();}
  expect(await upgradeProcessing(f.settings,'test',9)).toEqual({schemaBefore:10,schemaAfter:10,result:'existing'});
 }finally{f.cleanup();}
});

it('11 upgrades a populated ten, verifies a restored backup and preserves the original open shift',async()=>{
 const f=createAccessTestRoot({schemaVersion:3});
 try{
  const source=await seedVersionThreeStorage(f.settings);
  const {migrateToShiftsVersion}=await import('../../src/server/database/application-migrations');
  migrateToShiftsVersion(f.settings);
  const old=openDatabase(f.settings);
  try{old.sqlite.prepare("INSERT INTO shift_events VALUES(?,1,1,'start',?,?)").run(source.actorId,1000,'aaaaaaaa-bbbb-4444-8888-111111111111');}finally{old.close();}
  expect(await upgradeProcessing(f.settings,'test',10)).toMatchObject({schemaBefore:10,schemaAfter:11,preservedTables:47,restoredBackup:true,previousRowsPreserved:true,foreignKeyViolations:0});
  const c=openDatabase(f.settings);
  try{
   expect(c.sqlite.prepare('SELECT version,kind,occurred_at FROM shift_events').all()).toEqual([{version:1,kind:'start',occurred_at:1000}]);
   expect(c.sqlite.prepare('SELECT count(*) n FROM shift_corrections').get()).toEqual({n:0});
  }finally{c.close();}
  expect(await upgradeProcessing(f.settings,'test',10)).toEqual({schemaBefore:11,schemaAfter:11,result:'existing'});
 }finally{f.cleanup();}
});

it('12 restores the previous database, preserves a version-11 pending departure and its real shift mark',async()=>{
 const f=createAccessTestRoot({schemaVersion:3});
 try{
  const source=await seedVersionThreeStorage(f.settings);
  const {migrateToCorrectionVersion}=await import('../../src/server/database/application-migrations');
  migrateToCorrectionVersion(f.settings);const old=openDatabase(f.settings);
  try{
   old.sqlite.prepare("INSERT INTO shift_events VALUES(?,1,1,'start',1000,?)").run(source.actorId,'aaaaaaaa-bbbb-4444-8888-111111111111');
   old.sqlite.prepare(`INSERT INTO shift_corrections(employee_id,requested_by,shift_start,last_version,prior_revision,reference_date,start_at,old_end,proposed_end,
     reason,requested_at,command_id,fingerprint,before_work,before_break,after_work,after_break) VALUES(?,?,1,1,0,'2026-11-12',1000,NULL,60000,'TEST open',70000,?,?,69000,0,59000,0)`)
    .run(source.actorId,source.actorId,'aaaaaaaa-bbbb-4444-8888-222222222222','a'.repeat(64));
  }finally{old.close();}
  expect(await upgradeProcessing(f.settings,'test',11)).toMatchObject({schemaBefore:11,schemaAfter:12,preservedTables:49,restoredBackup:true,previousRowsPreserved:true,foreignKeyViolations:0});
  const db=openReadonlyAccessDatabase(f.settings);
  try{
   expect(db.sqlite.prepare('SELECT first,at,action,revision FROM effective_shift_marks').all()).toEqual([{first:1,at:1000,action:'start',revision:0}]);
   expect(db.sqlite.prepare('SELECT old_end,proposed_end FROM shift_corrections').get()).toEqual({old_end:null,proposed_end:60000});
   expect(db.sqlite.prepare('SELECT count(*) n FROM shift_amendments').get()).toEqual({n:0});
  }finally{db.close();}
  expect(await upgradeProcessing(f.settings,'test',11)).toEqual({schemaBefore:12,schemaAfter:12,result:'existing'});
 }finally{f.cleanup();}
});
