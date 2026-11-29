import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect, test } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { seedVersionThreeStorage } from '../support/pricing-storage-fixture';
import { migrateApplicationDatabase } from '../../src/server/database/application-migrations';
import { customerFeedback } from '../../src/server/feedback/service';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';

test('authenticates the author, preserves a customer observation once and restricts its source to the registered order', async () => {
  const fixture = createAccessTestRoot({schemaVersion:3});
  const s = fixture.settings;
  try {
    const source = await seedVersionThreeStorage(s);
    migrateApplicationDatabase(s);
    const db = new Database(s.databasePath);
    try {
      const {login} = db.prepare<[string],{login:string}>('SELECT login FROM employee_accounts WHERE id=?').get(source.actorId)!;
      const auth = createStaffAccess(s,{runtimeInstanceId:source.runtimeId});
      const {token} = await auth.login({login,password:source.password});
      const send = (input: Record<string,unknown>) => customerFeedback(s,source.runtimeId,token,input);
      const orderId = source.individualOrderId;
      const first = {action:'record',orderId,commandId:randomUUID(),serviceId:null,theme:'timing',sentiment:'negative',comment:'TEST Abholung später als erwartet'};
      expect(send(first)).toEqual({id:first.commandId});
      expect(send(first)).toEqual({id:first.commandId});
      expect(()=>send({...first,sentiment:'positive'})).toThrow('CONFLICT');
      expect(()=>send({...first,commandId:randomUUID(),serviceId:randomUUID()})).toThrow('INVALID_TARGET');
      expect(()=>send({...first,commandId:randomUUID(),orderId:source.draftId})).toThrow('NOT_AVAILABLE');
      expect(db.prepare('SELECT recorded_by, count(*) n FROM customer_feedback').get()).toEqual({recorded_by:source.actorId,n:1});
      expect(send({action:'view',orderId,sourceId:first.commandId})).toMatchObject({selected:{id:first.commandId,comment:first.comment},hasMore:false});
      expect(send({action:'view',orderId:source.groupOrderId,sourceId:first.commandId})).toMatchObject({selected:null,entries:[]});
      expect(()=>db.prepare('UPDATE customer_feedback SET comment=?').run('TEST overwrite')).toThrow('IMMUTABLE');
      for(let i=0;i<21;i++) send({...first,commandId:randomUUID(),comment:'TEST '+i});
      const page = send({action:'view',orderId,sourceId:first.commandId});
      if (!('entries' in page)) throw Error('Missing feedback page');
      expect(page.entries).toHaveLength(20); expect(page.hasMore).toBe(true);
      expect(page.selected?.id).toBe(first.commandId);
      const next = send({action:'view',orderId,before:page.entries.at(-1)?.id});
      if (!('entries' in next)) throw Error('Missing second page');
      expect(next.hasMore).toBe(false);
      expect(new Set([...page.entries,...next.entries].map(entry=>entry.id)).size).toBe(22);
      expect(()=>customerFeedback(s,source.runtimeId,randomUUID(),{action:'view',orderId})).toThrow();
      db.prepare("DELETE FROM employee_roles WHERE employee_id=? AND role IN ('Management','Reception')").run(source.actorId);
      expect(()=>send({action:'view',orderId})).toThrow('FORBIDDEN');
      expect(()=>send({...first,commandId:randomUUID()})).toThrow('FORBIDDEN');
    } finally {db.close();}
  } finally {fixture.cleanup();}
});
