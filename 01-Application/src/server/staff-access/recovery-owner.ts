import "server-only";
import type Database from "better-sqlite3";

// The initial administrator is the designated owner. Some legacy datasets have already pruned that event.
export function recoveryOwnerId(db:Database.Database):string|null {
  const records=db.prepare("SELECT target_id id FROM access_security_events WHERE event='AdministratorBootstrapped' LIMIT 2").all() as {id:string}[];
  if(records.length)return records.length===1?records[0]!.id:null;
  const owners=db.prepare(`SELECT a.id FROM employee_accounts a JOIN employee_roles r ON r.employee_id=a.id
    WHERE a.active=1 AND r.role IN ('Admin','Management') GROUP BY a.id HAVING COUNT(*)=2 LIMIT 2`).all() as {id:string}[];
  return owners.length===1?owners[0]!.id:null;
}
