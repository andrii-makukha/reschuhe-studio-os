import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { migrateApplicationDatabase } from '../../src/server/database/application-migrations';
import { seedVersionThreeStorage } from '../support/pricing-storage-fixture';
import { readDaySummary } from '../../src/server/day-summary/read-summary';
import { berlinDayBounds } from '../../src/shifts/berlin-calendar';
import { createAccessTestRoot } from '../support/access-test-root';

test('day close keeps an overnight shift visible and uses Berlin boundaries for stock differences', () => {
  const fixture = createAccessTestRoot({ schemaVersion: 37 });
  const db = new Database(fixture.settings.databasePath);
  try {
    const [start, end] = berlinDayBounds('2026-10-25'); // Autumn clock change, 25 hours.
    expect(end-start).toBe(25*3600000);
    const day = () => readDaySummary(db, end-1);
    expect(day()).toMatchObject({
      today: '2026-10-25', lots: [], openShifts: [], issuedToday: { pair: 0, piece: 0 },
      stockDifferencesToday: 0, pendingCorrections: 0,
    });

    const actor=randomUUID(), material=randomUUID();
    db.prepare("INSERT INTO employee_accounts VALUES(?,'day-test','TEST Shift','de',1,1,1,10,10)").run(actor);
    db.prepare("INSERT INTO stock_materials(id,name,bottle_ml,created_by,created_at) VALUES(?,'TEST stock',500,?,10)").run(material,actor);
    const count = db.prepare(`INSERT INTO stock_movements
      (id,material_id,version,delta,actor,at,count_reason,count_note,counted) VALUES(?,?,?,?,?,?,?,?,?)`);
    const dates=[start-1,start,end-1,end];
    for(const [index,at] of dates.entries()) {
      count.run(randomUUID(),material,index+1,10,actor,at,'surplus','TEST correction',10*(index+1));
    }
    count.run(randomUUID(),material,5,0,actor,end+1,'matched',null,40);
    expect(readDaySummary(db, start).stockDifferencesToday).toBe(1);
    expect(day().stockDifferencesToday).toBe(2);
    expect(readDaySummary(db,end+1).stockDifferencesToday).toBe(1);

    const mark = db.prepare('INSERT INTO shift_events VALUES(?,?,1,?,?,?)');
    mark.run(actor,1,'start',start-3600000,randomUUID());
    mark.run(actor,2,'break',start-60000,randomUUID());
    expect(day().openShifts).toEqual([{id:actor,name:'TEST Shift',state:'onBreak',start:start-3600000,activeOrder:null}]);
    mark.run(actor,3,'resume',start,randomUUID());
    expect(day().openShifts[0]?.state).toBe('working');
    mark.run(actor,4,'end',start+3600000,randomUUID());
    expect(day().openShifts).toEqual([]);
  } finally { db.close(); fixture.cleanup(); }
});


test('registered intake is visible before agreement, with no draft quantities in the physical stock', async () => {
  const fixture = createAccessTestRoot({ schemaVersion: 3 });
  try {
    const orders = await seedVersionThreeStorage(fixture.settings);
    migrateApplicationDatabase(fixture.settings);
    const db = new Database(fixture.settings.databasePath, { readonly: true });
    try {
      const snapshot = readDaySummary(db);
      expect(snapshot.lots.map(lot => lot.orderId).sort()).toEqual([orders.groupOrderId,orders.individualOrderId].sort());
      expect(snapshot.lots.find(lot => lot.orderId === orders.groupOrderId)).toMatchObject({
        stage: 'intake', quantity: 30, unit: 'pair', assignee: null, services: [],
      });
      expect(snapshot.lots.every(lot => lot.stage === 'intake')).toBe(true);
    } finally { db.close(); }
  } finally { fixture.cleanup(); }
});

test('F37 observes corrected shift facts, current general work, eligibility and Dry Box faults', () => {
  const fixture = createAccessTestRoot({schemaVersion:37});
  const db = new Database(fixture.settings.databasePath);
  try {
    const [midnight] = berlinDayBounds('2026-10-25');
    const now = midnight + 90 * 60_000;
    const employee = (role: string, mustChange = 0) => {
      const id = randomUUID();
      db.prepare("INSERT INTO employee_accounts VALUES(?,?,'TEST Worker','de',1,1,1,10,10)").run(id,id);
      db.prepare('INSERT INTO employee_roles VALUES(?,?)').run(id,role);
      db.prepare("INSERT INTO password_credentials VALUES(?,'TEST fixture',1,?,10)").run(id,mustChange);
      db.prepare("INSERT INTO shift_events VALUES(?,1,1,'start',?,?)").run(id,midnight-60_000,randomUUID());
      return id;
    };
    const master = employee('ProcessingEmployee');
    employee('Reception');
    employee('ProcessingEmployee',1);
    const read = () => readDaySummary(db,now).shiftPlan;
    expect(read().workers.map(w => [w.id,w.status])).toEqual([[master,'available']]);
    db.prepare("INSERT INTO general_work_events VALUES(?,1,1,'cleaning',?,?)").run(master,midnight+10_000,randomUUID());
    expect(read().workers[0]).toMatchObject({status:'general',spans:[
      {kind:'shift',start:midnight,end:now,itemId:null}, {kind:'general',start:midnight+10_000,end:now,itemId:null},
    ]});
    db.prepare("INSERT INTO shift_events VALUES(?,2,1,'break',?,?)").run(master,midnight+20_000,randomUUID());
    expect(read().workers[0]).toMatchObject({status:'onBreak',spans:[
      {kind:'shift',start:midnight,end:midnight+20_000}, {kind:'general',start:midnight+10_000,end:midnight+20_000},
      {kind:'break',start:midnight+20_000,end:now},
    ]});
    expect(read().dryBox).toMatchObject({capacity:12,free:12,bookable:12,outOfOrder:false});
    db.prepare(`INSERT INTO equipment_events(item_id,version,kind,command_id,at,actor,responsible,note)
      SELECT id,1,'fault',?,?,?,?, 'TEST' FROM drying_places WHERE name='Bieffe Dry Box'`)
      .run(randomUUID(),now,master,master);
    expect(read().dryBox).toMatchObject({capacity:12,free:12,bookable:0,outOfOrder:true});
    db.prepare("UPDATE employee_accounts SET active=0 WHERE id=?").run(master);
    expect(read().workers).toEqual([]);
  } finally { db.close(); fixture.cleanup(); }
});
