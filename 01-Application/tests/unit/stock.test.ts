import {expect,test} from 'vitest';
import {hundredths} from '../../src/inventory/materials';
import {createAccessTestRoot} from '../support/access-test-root';
import {upgradeProcessing} from '../../scripts/upgrade-processing';

test('stock upgrade preserves schema 24 data, verifies its backup and is repeatable',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:24});
  try{
    expect(await upgradeProcessing(fixture.settings,'test',24)).toMatchObject({
      schemaBefore:24,schemaAfter:25,restoredBackup:true,previousRowsPreserved:true,preservedTables:68,foreignKeyViolations:0
    });
    expect(await upgradeProcessing(fixture.settings,'test',24)).toMatchObject({result:'existing',schemaAfter:25});
  }finally{fixture.cleanup();}
});
test('ml quantities and procurement prices preserve decimals without floating point rounding',()=>{
  expect(hundredths('6,25')).toBe(625);expect(hundredths('48.01')).toBe(4801);
  for(const invalid of ['-1','0.001','1e6','','1,2.3']) expect(hundredths(invalid)).toBeNaN();
});

test('catalogue upgrade links an existing C bottle and preserves a stocked receipt and an existing drying place',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:25});
  const {default:Database}=await import('better-sqlite3');
  try{
    const old=new Database(fixture.settings.databasePath);
    try{
      old.pragma('foreign_keys=ON');
      old.exec(`INSERT INTO employee_accounts VALUES('test','stock-test','TEST','de',1,1,1,10,10);
        INSERT INTO stock_materials VALUES('existing','Previous C',500,'C','test',10);
        INSERT INTO stock_movements(id,material_id,version,delta,bottles,unit_cents,actor,at)
        VALUES('delivery','existing',1,50000,1,1250,'test',10);
        INSERT INTO drying_places VALUES('old-place','Existing place',3,'test');`);
    }finally{old.close();}
    expect(await upgradeProcessing(fixture.settings,'test',25)).toMatchObject({schemaAfter:26,preservedTables:70,restoredBackup:true,previousRowsPreserved:true});
    expect(await upgradeProcessing(fixture.settings,'test',25)).toMatchObject({result:'existing'});
    const db=new Database(fixture.settings.databasePath,{readonly:true});
    try{
      expect(db.prepare('SELECT count(*) n FROM stock_profiles').get()).toEqual({n:8});
      expect(db.prepare('SELECT p.code,m.id,e.delta,e.unit_cents FROM stock_profiles p JOIN stock_materials m ON m.product_code=p.code JOIN stock_movements e ON e.material_id=m.id').all()).toEqual([{code:'C',id:'existing',delta:50000,unit_cents:1250}]);
      expect(db.prepare('SELECT name,capacity FROM drying_places ORDER BY name').all()).toEqual([{name:'Bieffe Dry Box',capacity:12},{name:'Existing place',capacity:3}]);
    }finally{db.close();}
  }finally{fixture.cleanup();}
});

test('service allocation upgrade preserves a previously received bottle without inventing a service booking',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:26});
  const {default:Database}=await import('better-sqlite3');
  try{
    const old=new Database(fixture.settings.databasePath);
    try{
      old.pragma('foreign_keys=ON');
      old.exec(`INSERT INTO employee_accounts VALUES('manager','legacy-manager','TEST','de',1,1,1,10,10);
        INSERT INTO stock_materials VALUES('material','Legacy C',500,'C','manager',10);
        INSERT INTO stock_movements(id,material_id,version,delta,bottles,unit_cents,actor,at)
        VALUES('receipt','material',1,50000,1,1250,'manager',10);`);
    }finally{old.close();}
    expect(await upgradeProcessing(fixture.settings,'test',26)).toMatchObject({schemaAfter:27,previousRowsPreserved:true,restoredBackup:true,preservedTables:71});
    expect(await upgradeProcessing(fixture.settings,'test',26)).toMatchObject({result:'existing'});
    const db=new Database(fixture.settings.databasePath,{readonly:true});
    try{
      expect(db.prepare('SELECT delta,unit_cents FROM stock_movements').all()).toEqual([{delta:50000,unit_cents:1250}]);
      expect(db.prepare('SELECT count(*) n FROM stock_service_uses').get()).toEqual({n:0});
    }finally{db.close();}
  }finally{fixture.cleanup();}
});

test('physical counts preserve a schema 27 receipt and the service allocation foreign key',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:27});
  const {default:Database}=await import('better-sqlite3');
  try{
    const old=new Database(fixture.settings.databasePath);
    try{
      old.exec(`INSERT INTO employee_accounts VALUES('manager','count-manager','TEST','de',1,1,1,10,10);
        INSERT INTO stock_materials VALUES('material','Existing C',500,'C','manager',10);
        INSERT INTO stock_movements(id,material_id,version,delta,bottles,unit_cents,actor,at)
        VALUES('receipt','material',1,50000,1,1250,'manager',10);`);
    }finally{old.close();}
    expect(await upgradeProcessing(fixture.settings,'test',27)).toMatchObject({schemaAfter:28,previousRowsPreserved:true,restoredBackup:true,preservedTables:72});
    expect(await upgradeProcessing(fixture.settings,'test',27)).toMatchObject({result:'existing'});
    const db=new Database(fixture.settings.databasePath);
    try{
      expect(db.prepare('SELECT delta,unit_cents,counted,count_reason FROM stock_movements').all()).toEqual([{delta:50000,unit_cents:1250,counted:null,count_reason:null}]);
      expect(db.pragma('foreign_key_list(stock_service_uses)')).toContainEqual(expect.objectContaining({table:'stock_movements',from:'movement_id'}));
      expect(()=>db.prepare("UPDATE stock_movements SET delta=0 WHERE id='receipt'").run()).toThrow('IMMUTABLE');
    }finally{db.close();}
  }finally{fixture.cleanup();}
});
