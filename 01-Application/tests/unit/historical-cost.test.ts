import Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {expect,test} from 'vitest';
import {createAccessTestRoot} from '../support/access-test-root';
import {upgradeProcessing} from '../../scripts/upgrade-processing';
import {layerCents} from '../../src/server/costing/order-cost';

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
