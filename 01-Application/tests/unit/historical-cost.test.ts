import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {expect,test} from 'vitest';
import {createAccessTestRoot} from '../support/access-test-root';
import {upgradeProcessing} from '../../scripts/upgrade-processing';
import {allocateOverhead,setOverheadPolicy} from '../../src/server/costing/overhead';
import {migrateToDirectCostVersion} from '../../src/server/database/application-migrations';
import {seedVersionThreeStorage} from '../support/pricing-storage-fixture';
import {costForOrder,layerCents} from '../../src/server/costing/order-cost';

test('historical cost migration preserves existing movements and places later stock counts on the same FIFO axis',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:29});
  const material=randomUUID(),actor=randomUUID();
  try{
    const old=new Database(fixture.settings.databasePath);
    try{
      old.prepare("INSERT INTO employee_accounts VALUES(?,'f28-lead','TEST','de',1,1,1,10,10)").run(actor);
      old.prepare("INSERT INTO stock_materials(id,name,bottle_ml,created_by,created_at) VALUES(?,'TEST dose',500,?,10)").run(material,actor);
      old.prepare('INSERT INTO stock_movements(id,material_id,version,delta,bottles,unit_cents,actor,at) VALUES(?,?,1,50000,1,1250,?,10)').run(randomUUID(),material,actor);
      old.prepare("INSERT INTO stock_movements(id,material_id,version,delta,actor,at,count_reason,count_note,counted) VALUES(?,?,2,-300,?,11,'shortage','TEST',49700)").run(randomUUID(),material,actor);
    }finally{old.close();}
    expect(await upgradeProcessing(fixture.settings,'test',29)).toMatchObject({schemaAfter:30,restoredBackup:true,previousRowsPreserved:true});
    const current=new Database(fixture.settings.databasePath);
    try{
      const insert=current.prepare('INSERT INTO stock_movements(id,material_id,version,delta,actor,at,count_reason,count_note,counted) VALUES(?,?,?,?,?,12,?,?,?)');
      insert.run(randomUUID(),material,3,0,actor,'matched',null,49700);
      insert.run(randomUUID(),material,4,200,actor,'surplus','TEST unknown cost',49900);
      expect(current.prepare('SELECT incoming,start_qty,end_qty FROM stock_cost_ranges ORDER BY incoming,start_qty').all()).toEqual([
        {incoming:0,start_qty:0,end_qty:300},{incoming:1,start_qty:0,end_qty:50000},{incoming:1,start_qty:50000,end_qty:50200}]);
      expect(()=>current.prepare('UPDATE stock_cost_ranges SET start_qty=1').run()).toThrow('IMMUTABLE');
      expect(current.pragma('foreign_key_check')).toEqual([]);
    }finally{current.close();}
    expect(await upgradeProcessing(fixture.settings,'test',29)).toMatchObject({result:'existing',schemaAfter:30});
  }finally{fixture.cleanup();}
});
test('partial withdrawals conserve cents across fractional quantities and distinct purchases',()=>{
  expect([layerCents(0,1,3,1,1),layerCents(1,2,3,1,1),layerCents(2,3,3,1,1)]).toEqual([0,1,0]);
  expect(layerCents(49500,50000,50000,1,1250)+layerCents(0,300,50000,1,2500)).toBe(27);
  expect(layerCents(0,50000,50000,1,0)).toBe(0);
});

test('allocating thirds of a cent conserves the order total across service phases and rule versions',()=>{
  const hourlyRows=[0,1,2].map(()=>({overheadShares:[
    {version:1,budgetCents:1,capacityHundredths:300,workMs:3600000,cents:0},
    {version:2,budgetCents:2,capacityHundredths:300,workMs:3600000,cents:0}
  ]}));
  allocateOverhead(hourlyRows);
  expect(hourlyRows.map(row=>row.overheadShares.map(share=>share.cents))).toEqual([[0,1],[1,0],[0,1]]);
});

test('upgrading an archived v30 direct-cost snapshot preserves its bytes and never infers historical overhead',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:3});
  try {
    const sample=await seedVersionThreeStorage(fixture.settings);
    migrateToDirectCostVersion(fixture.settings);
    const at=Date.now();
    const snapshot=JSON.stringify({number:'RS-2026-B-0001',closedAt:at,unattributedVolume:0,
      initialCents:1720,reworkCents:420,totalCents:2140,lines:[{lineId:randomUUID(),position:1,
        nameDe:'Imprägnierung',nameRu:'Защита',unit:'pair',quantity:8,rework:false,workMs:2400000,volume:4800,
        laborCents:1600,materialCents:120,totalCents:1720,missingRateMs:0,unpricedVolume:0},
      {lineId:randomUUID(),position:1,nameDe:'Imprägnierung',nameRu:'Защита',unit:'pair',quantity:8,rework:true,
        workMs:600000,volume:800,laborCents:400,materialCents:20,totalCents:420,missingRateMs:0,unpricedVolume:0}]});
    const before=new Database(fixture.settings.databasePath);
    try{before.prepare('INSERT INTO closed_order_costs VALUES(?,?,?)').run(sample.groupOrderId,at,snapshot);}
    finally{before.close();}
    expect(await upgradeProcessing(fixture.settings,'test',30)).toMatchObject({schemaAfter:31,restoredBackup:true,preservedTables:78,previousRowsPreserved:true});
    const db=new Database(fixture.settings.databasePath);
    try {
      const receipt=setOverheadPolicy(db,sample.actorId,at+1,{action:'cost-set-overhead',commandId:randomUUID(),
        expectedVersion:0,budgetCents:180000,capacityHundredths:15000});
      expect(receipt.version).toBe(1);
      expect(costForOrder(db,sample.groupOrderId)).toMatchObject({totalCents:2140,overheadCents:null,fullCents:null,
        legacyDirectOnly:true,lines:[{totalCents:1720,fullCents:null},{totalCents:420,fullCents:null}]});
      expect(db.prepare('SELECT snapshot FROM closed_order_costs WHERE order_id=?').pluck().get(sample.groupOrderId)).toBe(snapshot);
      expect(()=>db.prepare('UPDATE overhead_policies SET budget_cents=1').run()).toThrow('IMMUTABLE');
      expect(db.pragma('foreign_key_check')).toEqual([]);
    } finally { db.close(); }
    expect(await upgradeProcessing(fixture.settings,'test',30)).toMatchObject({result:'existing',schemaAfter:31});
  } finally { fixture.cleanup(); }
});
