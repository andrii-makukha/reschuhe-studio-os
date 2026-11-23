import "server-only";
import type Database from "better-sqlite3";

// The caller verifies identity, permissions and target version in the same write transaction.
export function replacePassword(db:Database.Database,employeeId:string,hash:string,temporary:boolean,now:number) {
  db.prepare("UPDATE password_credentials SET password_hash=?,version=version+1,must_change=?,changed_at=? WHERE employee_id=?").run(hash,Number(temporary),now,employeeId);
  db.prepare("UPDATE employee_accounts SET auth_version=auth_version+1,version=version+1,updated_at=? WHERE id=?").run(now,employeeId);
  db.prepare("UPDATE employee_sessions SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL").run(now,employeeId);
}
