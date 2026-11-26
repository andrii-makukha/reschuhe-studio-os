import Database from 'better-sqlite3';
import {expect,test} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createAccessTestRoot} from '../support/access-test-root';
import {upgradeProcessing} from '../../scripts/upgrade-processing';
import {recordEquipmentEvent,registerEquipment,equipmentHistory} from '../../src/server/inventory/equipment';
import {readDryingPlaces} from '../../src/server/processing/drying-state';

test('schema 29 carries every existing dryer forward once and links subsequently created places',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:28}),id=randomUUID(),actor=randomUUID();
  try{
    const old=new Database(fixture.settings.databasePath);
    try{
      old.prepare("INSERT INTO employee_accounts VALUES(?,'equipment-lead','TEST','de',1,1,1,10,10)").run(actor);
      old.prepare('INSERT INTO drying_places(id,name,capacity,created_by) VALUES(?,?,?,?)').run(id,'TEST Rack',8,actor);
    }finally{old.close();}
    expect(await upgradeProcessing(fixture.settings,'test',28)).toMatchObject({schemaBefore:28,schemaAfter:29,restoredBackup:true,previousRowsPreserved:true,preservedTables:72});
    expect(await upgradeProcessing(fixture.settings,'test',28)).toMatchObject({result:'existing',schemaAfter:29});
    const db=new Database(fixture.settings.databasePath);
    try{
      expect(readDryingPlaces(db)).toEqual(expect.arrayContaining([
        expect.objectContaining({name:'Bieffe Dry Box',capacity:12,outOfOrder:false}),
        expect.objectContaining({id,name:'TEST Rack',capacity:8,outOfOrder:false})]));
      const fresh=randomUUID();
      db.prepare('INSERT INTO drying_places(id,name,capacity,created_by) VALUES(?,?,?,?)').run(fresh,'TEST New',3,actor);
      expect(db.prepare("SELECT count(*) n FROM equipment_items WHERE kind='dryer' AND id=drying_place_id").get()).toEqual({n:3});
      expect(db.prepare('SELECT count(*) n FROM equipment_events').get()).toEqual({n:0});
      expect(db.pragma('foreign_key_check')).toEqual([]);
    }finally{db.close();}
  }finally{fixture.cleanup();}
});

test('equipment history keeps exact outage boundaries, rejects stale versions and pages without dropping repairs',()=>{
  const fixture=createAccessTestRoot(),db=new Database(fixture.settings.databasePath),actor=randomUUID(),itemId=randomUUID();
  try{
    db.pragma('foreign_keys=ON');
    db.prepare("INSERT INTO employee_accounts VALUES(?,'tool-keeper','TEST','de',1,1,1,10,10)").run(actor);
    const create={action:'equipment-create',commandId:itemId,kind:'brush',name:'TEST Horsehair',replaceOn:'2027-01-15'};
    expect(registerEquipment(db,actor,create)).toEqual(registerEquipment(db,actor,create));
    expect(()=>registerEquipment(db,actor,{...create,commandId:randomUUID(),replaceOn:'2027-02-31'})).toThrow('INVALID_INPUT');
    const fault={action:'equipment-fault',commandId:randomUUID(),itemId,expectedVersion:0,note:'Handle',responsibleId:null};
    const repair={action:'equipment-repair',commandId:randomUUID(),itemId,expectedVersion:1,note:'Replaced'};
    recordEquipmentEvent(db,actor,1000,fault);
    expect(()=>recordEquipmentEvent(db,actor,999,repair)).toThrow('CLOCK_CONFLICT');
    expect(()=>recordEquipmentEvent(db,actor,2000,{...fault,commandId:randomUUID()})).toThrow('CONFLICT');
    recordEquipmentEvent(db,actor,61000,repair);
    expect(recordEquipmentEvent(db,actor,62000,fault).version).toBe(1);
    expect(equipmentHistory(db,{itemId}).items[0]).toMatchObject({started:1000,ended:61000,reason:'Handle',repair:'Replaced'});
    for(let i=1;i<=20;i++){
      recordEquipmentEvent(db,actor,62000+i*2,{...fault,commandId:randomUUID(),expectedVersion:i*2});
      recordEquipmentEvent(db,actor,62001+i*2,{...repair,commandId:randomUUID(),expectedVersion:i*2+1});
    }
    const first=equipmentHistory(db,{itemId}),second=equipmentHistory(db,{itemId,before:first.next});
    expect(first.items).toHaveLength(20);expect(second.items.map(row=>row.version)).toEqual([1]);expect(second.next).toBeNull();
    expect(()=>db.prepare('DELETE FROM equipment_events WHERE item_id=?').run(itemId)).toThrow('IMMUTABLE');
    expect(()=>db.prepare('UPDATE equipment_events SET at=0 WHERE item_id=?').run(itemId)).toThrow('IMMUTABLE');
  }finally{db.close();fixture.cleanup();}
});
