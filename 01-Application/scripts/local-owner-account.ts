import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { DataSettings } from '../src/server/config/data-settings';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../src/server/database/access-database';
import { hashPassword } from '../src/server/staff-access/password-hashing';
import { recoveryOwnerId } from '../src/server/staff-access/recovery-owner';
import { replacePassword } from '../src/server/staff-access/replace-password';

type Owner={id:string;login:string;version:number};
function owner(db:Database.Database):Owner {
  const id=recoveryOwnerId(db);
  const row=db.prepare("SELECT a.id,a.login,a.version FROM employee_accounts a JOIN employee_roles r ON r.employee_id=a.id WHERE a.id=? AND a.active=1 AND r.role='Admin'").get(id) as Owner|undefined;
  if(!row)throw new Error('OWNER_UNAVAILABLE');
  return row;
}
// Offline use only; the interactive launcher checks Mac authority before reading the account.
export function ownerForRecovery(settings:DataSettings) {
  const connection=openReadonlyAccessDatabase(settings);
  try {return {dataset:connection.environment.datasetId,...connection.sqlite.transaction(()=>owner(connection.sqlite)).deferred()};}
  finally {connection.close();}
}
export async function setLocalOwnerPassword(settings:DataSettings,expected:ReturnType<typeof ownerForRecovery>,password:string,deadline:number) {
  const hash=await hashPassword(password);
  const connection=openAccessDatabase(settings);
  try {
    connection.sqlite.transaction(()=>{
      const current=owner(connection.sqlite),now=Date.now();
      if(now>=deadline||current.id!==expected.id||current.version!==expected.version||connection.environment.datasetId!==expected.dataset)throw new Error('CONFLICT');
      replacePassword(connection.sqlite,current.id,hash,false,now);
      connection.sqlite.prepare("INSERT INTO access_security_events(id,occurred_at,event,actor_id,target_id,reason) VALUES(?,?,'OwnerPasswordRecovered',NULL,?,'LOCAL_MAC_ADMIN_APPROVAL')").run(randomUUID(),now,current.id);
    }).immediate();
  } finally {connection.close();}
}
