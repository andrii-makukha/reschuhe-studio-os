import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessEmployee, AccessRole } from "../../src/staff-access/access-contract";
import { createStaffAccess, DEVELOPMENT_ACCESS_RETENTION } from "../../src/server/staff-access/staff-access-service";
import { ownerForRecovery,setLocalOwnerPassword } from "../../scripts/local-owner-account";
import * as passwords from "../../src/server/staff-access/password-hashing";
import { openAccessDatabase } from "../../src/server/database/access-database";
import * as accessDatabase from "../../src/server/database/access-database";
import { createAccessTestRoot } from "../support/access-test-root";
import { changePreferences, changeSetting } from "../../src/server/settings/settings-store";

type Fixture = ReturnType<typeof createAccessTestRoot>;
let fixture: Fixture;
let time: number;
let service: ReturnType<typeof createStaffAccess>;
const secret = () => `${randomBytes(24).toString("base64url")} Äя🙂`;
const commandId = () => randomUUID();
function db<T>(action: (sqlite: ReturnType<typeof openAccessDatabase>["sqlite"]) => T): T {
  const connection = openAccessDatabase(fixture.settings);
  try { return action(connection.sqlite); } finally { connection.close(); }
}
function count(table: string): number {
  if (!["employee_accounts", "employee_sessions", "access_commands", "access_hash_leases", "access_security_events", "access_rate_buckets"].includes(table)) throw new Error("Unexpected test table");
  return db(sqlite => sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count;
}
async function bootstrap() {
  const password = secret();
  const employee = await service.bootstrapAdministrator({ login: "owner", displayName: "Synthetic owner", locale: "de", password, roles: ["Admin", "Management"] });
  const access = await service.login({ login: "owner", password });
  return { password, employee, ...access };
}
async function createReadyEmployee(token: string, login: string, grantedRoles: readonly AccessRole[]) {
  const initialPassword = secret(), password = secret();
  const created = await service.createEmployee(token, { login, displayName: `Synthetic ${login}`, locale: "ru", roles: grantedRoles, password: initialPassword, commandId: commandId() });
  const temporary = await service.login({ login, password: initialPassword });
  await service.changeOwnPassword(temporary.token, { currentPassword: initialPassword, newPassword: password, commandId: commandId() });
  const access = await service.login({ login, password });
  return { employee: access.session.employee, created, password, ...access };
}
function updateInput(employee: AccessEmployee, patch: Partial<{ roles: readonly AccessRole[]; active: boolean; displayName: string; locale: "de" | "ru" }> = {}) {
  return { id: employee.id, displayName: employee.displayName, locale: employee.locale, roles: employee.roles, active: employee.active, expectedVersion: employee.version, commandId: commandId(), ...patch };
}

beforeEach(() => {
  fixture = createAccessTestRoot(); time = Date.now();
  // These tests jump the clock past five minutes on purpose; the F78 default of 5 minutes has its own tests.
  service = createStaffAccess(fixture.settings, { now: () => time, runtimeInstanceId: "unit-runtime-instance", policy: { idleMs: 15 * 60_000 } });
});
afterEach(() => { vi.restoreAllMocks(); fixture.cleanup(); });

describe("explicit employee bootstrap and native password hashing", () => {
  it("has no automatic account, bootstraps exactly once and stores only a protected Argon2id verifier", async () => {
    expect(service.getSetupState()).toEqual({ bootstrapped: false });
    expect(count("employee_accounts")).toBe(0);
    const owner = await bootstrap();
    expect(service.getSetupState()).toEqual({ bootstrapped: true });
    expect(owner.employee.roles).toEqual(["Admin", "Management"]);
    const hash = db(sqlite => sqlite.prepare("SELECT password_hash FROM password_credentials").get() as { password_hash: string }).password_hash;
    expect(hash.startsWith("$argon2id$v=19$m=65536,t=3,p=1$")).toBe(true);
    expect(hash.includes(owner.password)).toBe(false);
    await expect(service.bootstrapAdministrator({ login: "another_owner", displayName: "Synthetic second", locale: "de", password: secret(), roles: ["Admin"] })).rejects.toMatchObject({ code: "ALREADY_BOOTSTRAPPED" });
    expect(count("employee_accounts")).toBe(1);
    expect(db(sqlite => (sqlite.prepare("SELECT COUNT(*) AS count FROM access_security_events WHERE event='AdministratorBootstrapped'").get() as {count:number}).count)).toBe(1);
  });
  it("rejects a weak or malformed new password and never trims a valid phrase", async () => {
    for (const value of ["", "123456789012345", " ".repeat(15), "🙂".repeat(15), "x".repeat(129), `malformed${"\ud800"}surrogate-string`]) {
      expect(() => passwords.validateNewPassword(value)).toThrowError("INVALID_INPUT");
    }
    const password = ` ${secret()} `;
    const hash = await passwords.hashPassword(password);
    expect(await passwords.verifyPassword(hash, password)).toBe(true);
    expect(await passwords.verifyPassword(hash, password.trim())).toBe(false);
    expect(await passwords.verifyPassword(hash, secret())).toBe(false);
    expect(await passwords.verifyPassword("$argon2id$v=19$m=999999999,t=3,p=1$x$x", password)).toBe(false);
  });
  it("accepts boundary-length Unicode phrases without hidden truncation", async () => {
    const minimum = Array.from(secret()).slice(0,15).join("");
    const maximum = `${randomBytes(8).toString("hex")}${"я🙂".repeat(56)}`;
    expect(Array.from(maximum).length).toBe(128);
    for (const password of [minimum, maximum]) {
      passwords.validateNewPassword(password);
      const hash = await passwords.hashPassword(password);
      expect(await passwords.verifyPassword(hash,password)).toBe(true);
    }
  });
  it("two actual Node processes cannot both become the first administrator", async () => {
    const modulePath = path.resolve("src/server/staff-access/staff-access-service.ts");
    const script = `import fs from 'node:fs'; import {createStaffAccess} from ${JSON.stringify(modulePath)}; const input=JSON.parse(fs.readFileSync(0,'utf8'));const access=createStaffAccess(input.settings,{runtimeInstanceId:'concurrent-bootstrap'});try{await access.bootstrapAdministrator(input.account);process.stdout.write(JSON.stringify({outcome:'created'}));}catch(error){process.stdout.write(JSON.stringify({outcome:error.code}));}`;
    function child(index: number) {
      return new Promise<{ outcome: string }>((resolve,reject) => {
        const processChild=spawn(process.execPath,["--conditions=react-server","--import=tsx","--input-type=module","-e",script],{cwd:process.cwd(),stdio:["pipe","pipe","pipe"]});
        let output="", errors="";
        processChild.stdout.on("data",chunk=>output+=chunk.toString()); processChild.stderr.on("data",chunk=>errors+=chunk.toString());
        processChild.on("error",reject);processChild.on("close",code=>{
          if(code!==0)reject(new Error(`Bootstrap child failed (${code}): ${errors.slice(0,300)}`));else resolve(JSON.parse(output));
        });
        processChild.stdin.end(JSON.stringify({settings:fixture.settings,account:{login:`owner_${index}`,displayName:"Synthetic process owner",locale:"de",password:secret(),roles:["Admin"]}}));
      });
    }
    const results=await Promise.all([child(1),child(2)]);
    expect(results.map(result=>result.outcome).sort()).toEqual(["ALREADY_BOOTSTRAPPED","created"]);
    expect(count("employee_accounts")).toBe(1);
  },20_000);
});

describe("password recovery",()=>{
  it("checks administrator authority, command replay, target version and old sessions",async()=>{
    const owner=await bootstrap(),operator=await createReadyEmployee(owner.token,"recovery-user",["ProcessingEmployee"]);
    const request={id:operator.employee.id,password:secret(),expectedVersion:operator.employee.version,commandId:commandId()};
    await expect(service.resetStaffPassword(operator.token,request)).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(service.resetStaffPassword(owner.token,{...request,id:owner.employee.id})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(service.resetStaffPassword(owner.token,{...request,expectedVersion:request.expectedVersion+1})).rejects.toMatchObject({code:"CONFLICT"});
    time+=5*60_000+1;
    await expect(service.resetStaffPassword(owner.token,request)).rejects.toMatchObject({code:"REAUTHENTICATION_REQUIRED"});
    await service.reauthenticate(owner.token,owner.password);
    await service.resetStaffPassword(owner.token,request);
    await service.resetStaffPassword(owner.token,request);
    await expect(service.resetStaffPassword(owner.token,{...request,password:secret()})).rejects.toMatchObject({code:"CONFLICT"});
    expect(service.getSession(operator.token)).toBeNull();
    expect((await service.login({login:operator.employee.login,password:request.password})).session.employee.mustChangePassword).toBe(true);
    expect((await service.listSecurityEvents(owner.token)).filter(e=>e.event==="StaffPasswordReset")).toHaveLength(1);
  });
  it("only the owner can reset another administrator and cannot be reset through the staff directory",async()=>{
    const owner=await bootstrap(),admin=await createReadyEmployee(owner.token,"second-admin",["Admin"]);
    const request={password:secret(),commandId:commandId()};
    await expect(service.resetStaffPassword(admin.token,{...request,id:owner.employee.id,expectedVersion:owner.employee.version})).rejects.toMatchObject({code:"FORBIDDEN"});
    await service.resetStaffPassword(owner.token,{...request,id:admin.employee.id,expectedVersion:admin.employee.version});
    expect(service.getSession(admin.token)).toBeNull();
  });
  it("rejects expired or stale owner approvals and preserves the person's roles and business identity",async()=>{
    const owner=await bootstrap(),target=ownerForRecovery(fixture.settings),password=secret();
    await expect(setLocalOwnerPassword(fixture.settings,target,password,0)).rejects.toThrow("CONFLICT");
    await expect(setLocalOwnerPassword(fixture.settings,{...target,dataset:randomUUID()},password,Date.now()+30000)).rejects.toThrow("CONFLICT");
    expect(service.getSession(owner.token)?.employee.id).toBe(owner.employee.id);
    await setLocalOwnerPassword(fixture.settings,target,password,Date.now()+30000);
    await expect(setLocalOwnerPassword(fixture.settings,target,secret(),Date.now()+30000)).rejects.toThrow("CONFLICT");
    expect(service.getSession(owner.token)).toBeNull();
    const current=await service.login({login:target.login,password});
    expect(current.session.employee).toMatchObject({id:owner.employee.id,roles:owner.employee.roles,mustChangePassword:false});
  });
});

describe("server sessions, failure paths and resource limits", () => {
  it("checks unknown, inactive and wrong-password attempts with the same public failure and native verification path", async () => {
    const owner=await bootstrap();
    const employee=await service.createEmployee(owner.token,{login:"inactive_worker",displayName:"Synthetic inactive",locale:"de",roles:["ProcessingEmployee"],password:secret(),commandId:commandId()});
    await service.updateEmployee(owner.token,updateInput(employee,{active:false}));
    const verify=vi.spyOn(passwords,"verifyPassword");
    for(const login of ["owner","unknown_worker","inactive_worker"]) {
      await expect(service.login({login,password:secret()})).rejects.toMatchObject({code:"INVALID_CREDENTIALS"});
    }
    expect(verify).toHaveBeenCalledTimes(3);
    expect(count("employee_sessions")).toBe(1);
  });
  it("issues distinct opaque sessions and keeps authentication tokens out of DTOs and database plaintext", async () => {
    const owner=await bootstrap(), second=await service.login({login:"owner",password:owner.password});
    expect(owner.token===second.token).toBe(false);
    expect(owner.session.contextId===second.session.contextId).toBe(false);
    expect(owner.session.csrfToken===second.session.csrfToken).toBe(false);
    expect(owner.token.length).toBe(43);
    const serialized=JSON.stringify(second.session);
    expect(serialized.includes(second.token)).toBe(false);expect(serialized.includes(owner.password)).toBe(false);
    const records=JSON.stringify(db(sqlite=>sqlite.prepare("SELECT * FROM employee_sessions").all()));
    expect(records.includes(owner.token)).toBe(false);expect(records.includes(second.token)).toBe(false);
    expect(service.getSession("A".repeat(43))).toBeNull();
  });
  it("readonly polling cannot extend idle lifetime; explicit activity is bounded by absolute expiry", async () => {
    service=createStaffAccess(fixture.settings,{now:()=>time,runtimeInstanceId:"unit-runtime-instance",policy:{idleMs:120_000,absoluteMs:300_000}});
    const owner=await bootstrap(), original=owner.session.idleExpiresAt;
    time+=61_000;
    expect(service.getSession(owner.token)?.idleExpiresAt).toBe(original);
    const touched=service.getSession(owner.token,{touch:true});
    expect(touched?.idleExpiresAt).toBe(time+120_000);
    time+=119_000;
    expect(service.getSession(owner.token)).not.toBeNull();
    time+=1_001;
    expect(service.getSession(owner.token)).toBeNull();
    const replacement=await service.login({login:"owner",password:owner.password});
    time=replacement.session.expiresAt-1;
    expect(service.getSession(replacement.token)).toBeNull();
  });
  it("F73: the studio idle setting only shortens the policy and carries the employee's view in the session", async () => {
    service=createStaffAccess(fixture.settings,{now:()=>time,runtimeInstanceId:"unit-runtime-instance",policy:{idleMs:10*60_000,absoluteMs:60*60_000}});
    const owner=await bootstrap();
    expect(owner.session.idleExpiresAt).toBe(time+10*60_000);
    expect(owner.session.preferences).toEqual({theme:"light",menu:"collapsed",version:0});
    db(sqlite=>changeSetting(sqlite,owner.employee.id,{key:"security.idle-minutes",value:5,expectedVersion:0,commandId:commandId()}));
    time+=61_000;
    expect(service.getSession(owner.token,{touch:true})?.idleExpiresAt).toBe(time+5*60_000);
    db(sqlite=>changeSetting(sqlite,owner.employee.id,{key:"security.idle-minutes",value:15,expectedVersion:1,commandId:commandId()}));
    time+=61_000;
    expect(service.getSession(owner.token,{touch:true})?.idleExpiresAt).toBe(time+10*60_000);
    db(sqlite=>changePreferences(sqlite,owner.employee.id,{theme:"dark",menu:"wide",expectedVersion:0,commandId:commandId()}));
    expect(service.getSession(owner.token)?.preferences).toEqual({theme:"dark",menu:"wide",version:1});
  });
  it("absolute expiry wins even when explicit activity continues", async () => {
    service=createStaffAccess(fixture.settings,{now:()=>time,runtimeInstanceId:"unit-runtime-instance",policy:{idleMs:120_000,absoluteMs:300_000}});
    const owner=await bootstrap();
    for(let i=0;i<4;i++){time+=60_000;expect(service.getSession(owner.token,{touch:true})).not.toBeNull();}
    expect(service.getSession(owner.token)?.idleExpiresAt).toBe(owner.session.expiresAt);
    time=owner.session.expiresAt;expect(service.getSession(owner.token,{touch:true})).toBeNull();
  });
  it("logout is idempotent and a new runtime instance rejects an old session", async () => {
    const owner=await bootstrap();
    const restarted=createStaffAccess(fixture.settings,{now:()=>time,runtimeInstanceId:"new-runtime-instance"});
    expect(restarted.getSession(owner.token)).toBeNull();
    await service.logout(owner.token);await service.logout(owner.token);
    expect(service.getSession(owner.token)).toBeNull();
    expect(db(sqlite=>(sqlite.prepare("SELECT COUNT(*) AS count FROM access_security_events WHERE event='LogoutCompleted'").get() as {count:number}).count)).toBe(1);
  });
  it("per-account throttling survives a restart without locking a different employee", async () => {
    const owner=await bootstrap(),worker=await createReadyEmployee(owner.token,"worker",["ProcessingEmployee"]);
    for(let i=0;i<8;i++)await expect(service.login({login:"owner",password:secret()})).rejects.toMatchObject({code:"INVALID_CREDENTIALS"});
    const restarted=createStaffAccess(fixture.settings,{now:()=>time,runtimeInstanceId:"new-runtime-instance"});
    await expect(restarted.login({login:"owner",password:owner.password})).rejects.toMatchObject({code:"RATE_LIMITED"});
    await expect(restarted.login({login:"worker",password:worker.password})).resolves.toHaveProperty("session");
    time+=5*60_000+1;
    await expect(restarted.login({login:"owner",password:owner.password})).resolves.toHaveProperty("session");
  });
  it("an exhausted global budget cannot grow per-account rows through rotating login names", async () => {
    await bootstrap();
    db(sqlite=>sqlite.prepare("UPDATE access_rate_buckets SET attempts=60 WHERE id='global:credentials'").run());
    const before=count("access_rate_buckets"),verify=vi.spyOn(passwords,"verifyPassword");
    for(let index=0;index<100;index++)await expect(service.login({login:`rotating_${index}`,password:secret()})).rejects.toMatchObject({code:"RATE_LIMITED"});
    expect(count("access_rate_buckets")).toBe(before);expect(verify).not.toHaveBeenCalled();
  }, 15_000); // The 100 independent SQLite requests can exceed five seconds on a busy Mac.
  it("SQLite leases enforce a shared native-work budget and stale leases recover", async () => {
    const owner=await bootstrap();
    db(sqlite=>{
      for(let i=0;i<2;i++)sqlite.prepare("INSERT INTO access_hash_leases VALUES(?,?,?,?)").run(randomUUID(),`other-process-${i}`,time,time+30_000);
    });
    const verify=vi.spyOn(passwords,"verifyPassword");
    await expect(service.login({login:"owner",password:owner.password})).rejects.toMatchObject({code:"RATE_LIMITED"});
    expect(verify).not.toHaveBeenCalled();
    time+=30_001;
    await expect(service.login({login:"owner",password:owner.password})).resolves.toHaveProperty("session");
    expect(count("access_hash_leases")).toBe(0);
  });
  it("prunes expired technical records during credential work while preserving employee identities", async () => {
    const owner=await bootstrap(),day=24*60*60_000;
    db(sqlite=>{
      sqlite.prepare("UPDATE access_security_events SET occurred_at=?").run(time-DEVELOPMENT_ACCESS_RETENTION.securityEventsMs-1);
      sqlite.prepare("UPDATE employee_sessions SET absolute_expires_at=?,idle_expires_at=?").run(time-DEVELOPMENT_ACCESS_RETENTION.expiredSessionsMs-1,time-DEVELOPMENT_ACCESS_RETENTION.expiredSessionsMs-1);
      sqlite.prepare("INSERT INTO access_commands VALUES(?,?,?,?,?,?,?)").run(owner.employee.id,"profile",commandId(),"synthetic-fingerprint",null,"null",time-DEVELOPMENT_ACCESS_RETENTION.commandsMs-1);
      sqlite.prepare("INSERT INTO access_security_events VALUES(?,?,?,?,?,?)").run(randomUUID(),time-day,"SyntheticRecent",owner.employee.id,owner.employee.id,"CONFIRMED");
    });
    expect(service.getSession(owner.token)).toBeNull();
    expect(count("employee_sessions")).toBe(1);expect(count("access_commands")).toBe(1);
    await service.login({login:"owner",password:owner.password});
    expect(count("employee_accounts")).toBe(1);expect(count("employee_sessions")).toBe(1);expect(count("access_commands")).toBe(0);
    const events=await service.listSecurityEvents((await service.login({login:"owner",password:owner.password})).token);
    expect(events.some(event=>event.event==="SyntheticRecent")).toBe(true);
    expect(events.filter(event=>event.event==="AdministratorBootstrapped").map(event=>event.targetId)).toEqual([owner.employee.id]);
    expect(events.filter(event=>event.event!=="AdministratorBootstrapped").every(event=>event.occurredAt>=time-DEVELOPMENT_ACCESS_RETENTION.securityEventsMs)).toBe(true);
  });
  it("coalesces failure events and never stores a rejected login or password in audit payload", async () => {
    await bootstrap();const rejectedLogin=`missing_${randomBytes(6).toString("hex")}`, password=secret();
    for(let i=0;i<8;i++)await expect(service.login({login:rejectedLogin,password})).rejects.toMatchObject({code:"INVALID_CREDENTIALS"});
    const audit=JSON.stringify(db(sqlite=>sqlite.prepare("SELECT * FROM access_security_events WHERE event='LoginFailed'").all()));
    expect(audit.includes(rejectedLogin)).toBe(false);expect(audit.includes(password)).toBe(false);expect(audit.includes("$argon2")).toBe(false);
    expect(db(sqlite=>(sqlite.prepare("SELECT COUNT(*) AS count FROM access_security_events WHERE event='LoginFailed'").get() as {count:number}).count)).toBe(1);
  });
});

describe("employee hierarchy and transactional mutations", () => {
  it("technical Admin does not automatically receive operational permissions", async () => {
    const password=secret();await service.bootstrapAdministrator({login:"technical_admin",displayName:"Synthetic technical",locale:"de",password,roles:["Admin"]});
    const access=await service.login({login:"technical_admin",password});
    expect(access.session.permissions.includes("staff:manage")).toBe(true);
    expect(access.session.permissions.includes("workspace:customers")).toBe(false);
    expect(access.session.permissions.includes("workspace:finance")).toBe(false);
  });
  it("Reception, Processing and Management cannot manage employees or read security audit", async () => {
    const owner=await bootstrap();
    for(const [index,role] of (["Reception","ProcessingEmployee","Management"] as const).entries()) {
      const worker=await createReadyEmployee(owner.token,`worker_${index}`,[role]);
      await expect(service.listEmployees(worker.token)).rejects.toMatchObject({code:"FORBIDDEN"});
      await expect(service.listSecurityEvents(worker.token)).rejects.toMatchObject({code:"FORBIDDEN"});
      await expect(service.createEmployee(worker.token,{login:`forbidden_${index}`,displayName:"Synthetic denied",locale:"de",roles:["Admin"],password:secret(),commandId:commandId()})).rejects.toMatchObject({code:"FORBIDDEN"});
    }
  });
  it("limits supervisor changes to operational accounts and roles, then revokes the old session", async () => {
    const owner = await bootstrap();
    const manager = await createReadyEmployee(owner.token, "supervisor", ["Management"]);
    const worker = await createReadyEmployee(owner.token, "master", ["Reception", "ProcessingEmployee"]);
    expect((await service.listEmployees(manager.token, "operators")).map(item => item.id)).toEqual([worker.employee.id]);
    await expect(service.listEmployees(worker.token, "operators")).rejects.toMatchObject({code:"FORBIDDEN"});
    for (const [target, change] of [
      [owner.employee, {active:false}], [manager.employee, {roles:["Reception"]}],
      [worker.employee, {roles:["Admin"]}], [worker.employee, {roles:["Management"]}],
      [worker.employee, {displayName:"Changed profile"}],
    ] as const) {
      await expect(service.updateEmployee(manager.token, updateInput(target, change))).rejects.toMatchObject({code:"FORBIDDEN"});
    }
    const revoke = updateInput(worker.employee, {roles:["ProcessingEmployee"]});
    const receipt = await service.updateEmployee(manager.token, revoke);
    expect(await service.updateEmployee(manager.token, revoke)).toEqual(receipt);
    expect(service.getSession(worker.token)).toBeNull();
    expect(service.getSession(manager.token)?.employee.id).toBe(manager.employee.id);
    expect(await service.listSecurityEvents(owner.token)).toContainEqual(expect.objectContaining({
      event:"EmployeeChanged", actorId:manager.employee.id, targetId:worker.employee.id,
    }));
  });
  it("requires a temporary password to change before normal permissions are available", async () => {
    const owner=await bootstrap(), initial=secret(), replacement=secret();
    const employee=await service.createEmployee(owner.token,{login:"new_admin",displayName:"Synthetic temporary",locale:"de",roles:["Admin"],password:initial,commandId:commandId()});
    const temporary=await service.login({login:"new_admin",password:initial});
    expect(temporary.session.employee.mustChangePassword).toBe(true);expect(temporary.session.permissions).toEqual(["profile:write"]);
    await expect(service.listEmployees(temporary.token)).rejects.toMatchObject({code:"PASSWORD_CHANGE_REQUIRED"});
    await service.updateOwnProfile(temporary.token,{displayName:employee.displayName,locale:"ru",expectedVersion:employee.version,commandId:commandId()});
    await service.changeOwnPassword(temporary.token,{currentPassword:initial,newPassword:replacement,commandId:commandId()});
    expect(service.getSession(temporary.token)).toBeNull();
    const ready=await service.login({login:"new_admin",password:replacement});
    expect(ready.session.employee.mustChangePassword).toBe(false);expect(ready.session.permissions.includes("staff:manage")).toBe(true);expect(ready.session.employee.locale).toBe("ru");
  });
  it("retries employee creation once without duplicate events and detects changed payload or password", async () => {
    const owner=await bootstrap(),password=secret();
    const input={login:"created_worker",displayName:"Synthetic created",locale:"de" as const,roles:["Reception"] as const,password,commandId:commandId()};
    const first=await service.createEmployee(owner.token,input),second=await service.createEmployee(owner.token,input);
    expect(first.id).toBe(second.id);expect(count("employee_accounts")).toBe(2);
    await expect(service.createEmployee(owner.token,{...input,displayName:"Different"})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(service.createEmployee(owner.token,{...input,password:secret()})).rejects.toMatchObject({code:"CONFLICT"});
    expect(db(sqlite=>(sqlite.prepare("SELECT COUNT(*) AS count FROM access_security_events WHERE event='EmployeeCreated'").get() as {count:number}).count)).toBe(1);
    const command=JSON.stringify(db(sqlite=>sqlite.prepare("SELECT * FROM access_commands").all()));
    expect(command.includes(password)).toBe(false);
  });
  it("rechecks a replay caller after slow duplicate-password verification", async () => {
    const owner=await bootstrap();
    const input={login:"replay_worker",displayName:"Synthetic replay",locale:"de" as const,roles:["Reception"] as const,password:secret(),commandId:commandId()};
    await service.createEmployee(owner.token,input);
    const originalVerify=passwords.verifyPassword;
    vi.spyOn(passwords,"verifyPassword").mockImplementationOnce(async (hash,password)=>{
      await service.logout(owner.token);
      return originalVerify(hash,password);
    });
    await expect(service.createEmployee(owner.token,input)).rejects.toMatchObject({code:"UNAUTHENTICATED"});
    expect(count("employee_accounts")).toBe(2);
  });
  it("stale profile versions cannot overwrite another editor and persisted locale follows the employee", async () => {
    const owner=await bootstrap(),worker=await createReadyEmployee(owner.token,"profile_worker",["Reception"]);
    await service.updateEmployee(owner.token,updateInput(worker.employee,{displayName:"Edited by administrator"}));
    await expect(service.updateOwnProfile(worker.token,{displayName:"Stale edit",locale:"de",expectedVersion:worker.employee.version,commandId:commandId()})).rejects.toMatchObject({code:"CONFLICT"});
    const current=service.getSession(worker.token)!;
    const profile=await service.updateOwnProfile(worker.token,{displayName:current.employee.displayName,locale:"de",expectedVersion:current.employee.version,commandId:commandId()});
    expect(profile.employee.locale).toBe("de");
    await service.logout(worker.token);
    expect((await service.login({login:"profile_worker",password:worker.password})).session.employee.locale).toBe("de");
  });
  it("requires recent reauthentication for privileged commands", async () => {
    const owner=await bootstrap();time+=5*60_000+1;
    const input={login:"later_worker",displayName:"Synthetic later",locale:"de" as const,roles:["Reception"] as const,password:secret(),commandId:commandId()};
    await expect(service.createEmployee(owner.token,input)).rejects.toMatchObject({code:"REAUTHENTICATION_REQUIRED"});
    await expect(service.reauthenticate(owner.token,secret())).rejects.toMatchObject({code:"INVALID_CREDENTIALS"});
    await service.reauthenticate(owner.token,owner.password);
    await expect(service.createEmployee(owner.token,input)).resolves.toHaveProperty("id");
  });
  it("role changes and deactivation revoke every existing session while preserving identity and history", async () => {
    const owner=await bootstrap(),worker=await createReadyEmployee(owner.token,"assigned_worker",["Reception"]);
    const second=await service.login({login:"assigned_worker",password:worker.password});
    const changed=await service.updateEmployee(owner.token,updateInput(worker.employee,{roles:["ProcessingEmployee"]}));
    expect(service.getSession(worker.token)).toBeNull();expect(service.getSession(second.token)).toBeNull();
    const again=await service.login({login:"assigned_worker",password:worker.password});
    expect(again.session.permissions.includes("workspace:processing")).toBe(true);expect(again.session.permissions.includes("workspace:customers")).toBe(false);
    const inactive=await service.updateEmployee(owner.token,updateInput(changed,{active:false}));
    expect(inactive.id).toBe(worker.employee.id);expect(service.getSession(again.token)).toBeNull();
    await expect(service.login({login:"assigned_worker",password:worker.password})).rejects.toMatchObject({code:"INVALID_CREDENTIALS"});
    expect((await service.listSecurityEvents(owner.token)).some(event=>event.targetId===worker.employee.id)).toBe(true);
  });
  it("cannot remove the last usable administrator even when another temporary Admin exists", async () => {
    const owner=await bootstrap();
    await service.createEmployee(owner.token,{login:"pending_admin",displayName:"Synthetic pending",locale:"de",roles:["Admin"],password:secret(),commandId:commandId()});
    await expect(service.updateEmployee(owner.token,updateInput(owner.employee,{active:false}))).rejects.toMatchObject({code:"LAST_ADMINISTRATOR"});
    await expect(service.updateEmployee(owner.token,updateInput(owner.employee,{roles:["Management"]}))).rejects.toMatchObject({code:"LAST_ADMINISTRATOR"});
    expect(service.getSession(owner.token)?.employee.active).toBe(true);
  });
  it("simultaneous administrative requests cannot remove both usable administrators", async () => {
    const owner=await bootstrap(),other=await createReadyEmployee(owner.token,"second_admin",["Admin"]);
    const results=await Promise.allSettled([
      service.updateEmployee(owner.token,updateInput(other.employee,{active:false})),
      service.updateEmployee(owner.token,updateInput(owner.employee,{active:false})),
    ]);
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(results.filter(result=>result.status==="rejected")).toHaveLength(1);
    expect(db(sqlite=>(sqlite.prepare("SELECT COUNT(*) AS count FROM employee_accounts a JOIN employee_roles r ON r.employee_id=a.id JOIN password_credentials c ON c.employee_id=a.id WHERE a.active=1 AND c.must_change=0 AND r.role='Admin'").get() as {count:number}).count)).toBe(1);
  });
  it("checks permission again after hashing, without holding a write transaction during Argon2", async () => {
    const owner=await bootstrap(),other=await createReadyEmployee(owner.token,"second_admin",["Admin"]);
    const originalHash=passwords.hashPassword;
    vi.spyOn(passwords,"hashPassword").mockImplementationOnce(async password=>{
      await service.updateEmployee(other.token,updateInput(owner.employee,{roles:["Management"]}));
      return originalHash(password);
    });
    await expect(service.createEmployee(owner.token,{login:"denied_after_hash",displayName:"Synthetic denied",locale:"de",roles:["Reception"],password:secret(),commandId:commandId()})).rejects.toMatchObject({code:"UNAUTHENTICATED"});
    expect(count("employee_accounts")).toBe(2);
  });
  it("an audit failure rolls back the administrative change and idempotency result", async () => {
    const owner=await bootstrap();
    const open=accessDatabase.openAccessDatabase;
    vi.spyOn(accessDatabase,"openAccessDatabase").mockImplementation(settings=>{
      const connection=open(settings);
      connection.sqlite.exec("CREATE TEMP TRIGGER synthetic_audit_failure BEFORE INSERT ON main.access_security_events BEGIN SELECT RAISE(ABORT,'synthetic unavailable'); END");
      return connection;
    });
    await expect(service.createEmployee(owner.token,{login:"rollback_worker",displayName:"Synthetic rollback",locale:"de",roles:["Reception"],password:secret(),commandId:commandId()})).rejects.toMatchObject({code:"STORAGE_UNAVAILABLE"});
    expect(count("employee_accounts")).toBe(1);expect(count("access_commands")).toBe(0);expect(count("access_hash_leases")).toBe(0);
  });
  it("password changes revoke parallel sessions and leave previous credentials unusable", async () => {
    const owner=await bootstrap(),other=await service.login({login:"owner",password:owner.password}),password=secret();
    await service.changeOwnPassword(owner.token,{currentPassword:owner.password,newPassword:password,commandId:commandId()});
    expect(service.getSession(owner.token)).toBeNull();expect(service.getSession(other.token)).toBeNull();
    await expect(service.login({login:"owner",password:owner.password})).rejects.toMatchObject({code:"INVALID_CREDENTIALS"});
    await expect(service.login({login:"owner",password})).resolves.toHaveProperty("session");
  });
});
