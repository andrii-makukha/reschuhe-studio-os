import "server-only";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { bindCamera, listCameras, revokeCamera } from '../passport/camera-registry';
import { replacePassword } from "./replace-password";
import { recoveryOwnerId } from "./recovery-owner";
import { accessRoles, hasOnlyOperatorRoles, permissionsForRoles, type AccessEmployee, type AccessErrorCode, type AccessLocale, type AccessPermission, type AccessRole, type AccessSession, type SecurityEventView } from "@/staff-access/access-contract";
import type { DataSettings } from "../config/data-settings";
import { openAccessDatabase, openReadonlyAccessDatabase } from "../database/access-database";
import { AccessError } from "./access-error";
import { hashPassword, isPasswordInput, validateNewPassword, verifyPassword } from "./password-hashing";
import { DUMMY_PASSWORD_HASH } from "./dummy-password-hash";
import { changedSetting, idleMinutes, profileTiles, readPreferences, tileSignIn } from "../settings/settings-store";
import { teamNow } from "../shifts/ledger";
import { shiftsEnding } from "../shifts/control";

type Sqlite = Database.Database;
type Value = string | number | null;
interface EmployeeRow { id: string; login: string; display_name: string; locale: AccessLocale; active: number; version: number; auth_version: number; must_change: number; password_hash: string; credential_version: number }
interface SessionRow { id: string; token_hash: string; employee_id: string; dataset_id: string; runtime_instance_id: string; auth_version: number; issued_at: number; last_activity_at: number; absolute_expires_at: number; idle_expires_at: number; reauthenticated_at: number; revoked_at: number | null }
interface RememberedRow { id: string; employee_id: string; dataset_id: string; token_hash: string; previous_token_hash: string | null; auth_version: number; created_at: number; expires_at: number; last_used_at: number; revoked_at: number | null }
interface CommandRow { payload_digest: string; secret_verifier: string | null; response_json: string }
interface SessionContext { employee: EmployeeRow; session: SessionRow; roles: AccessRole[]; permissions: readonly AccessPermission[] }
export interface AccessPolicy {
  idleMs: number; absoluteMs: number; recentAuthenticationMs: number; rememberedMs: number;
  accountWindowMs: number; accountAttempts: number; globalWindowMs: number; globalAttempts: number;
  /** F78 (owner 10.12.2026): wrong passwords on the whole sign-in screen, any profile; reaching the limit pauses sign-in. */
  screenWindowMs: number; screenFailures: number; screenPauseMs: number;
}
export const DEVELOPMENT_ACCESS_POLICY: Readonly<AccessPolicy> = Object.freeze({
  idleMs: 15 * 60_000, absoluteMs: 8 * 60 * 60_000, recentAuthenticationMs: 5 * 60_000,
  // Owner decision 05.12.2026: remembered sign-in on this Mac, Admin and Management only, 30 days.
  rememberedMs: 30 * 24 * 60 * 60_000,
  accountWindowMs: 5 * 60_000, accountAttempts: 8, globalWindowMs: 60_000, globalAttempts: 60,
  screenWindowMs: 10 * 60_000, screenFailures: 10, screenPauseMs: 10 * 60_000,
});
/** F78: one tile as the sign-in screen sees it — a name, whether a shift is open, and an id valid for this server run. */
export interface ProfileTileView { tileId: string; name: string; onShift: boolean; /** F74 §3.3 point 3: within the warning before the automatic close; no time or other detail. */ ending: boolean; /** The employee id only when this Mac already holds a remembered sign-in for it. */ remembered: string | null }
export interface SignInScreen { mode: "tiles" | "login"; idleMinutes: number; profiles: ProfileTileView[] }
/** What a sign-in pause records for the leadership: when, how many wrong passwords, which profiles were tried. */
export interface SignInPause { at: number; attempts: number; profiles: string[]; unknown: number }
export const DEVELOPMENT_ACCESS_RETENTION = Object.freeze({
  securityEventsMs: 90 * 24 * 60 * 60_000, commandsMs: 30 * 24 * 60 * 60_000, expiredSessionsMs: 7 * 24 * 60 * 60_000,
});
export interface StaffAccessOptions { now?: () => number; runtimeInstanceId: string; policy?: Partial<AccessPolicy> }
export interface BootstrapAdministratorInput { login: string; displayName: string; locale: AccessLocale; password: string; roles: readonly AccessRole[] }
export interface CreateEmployeeInput extends BootstrapAdministratorInput { commandId: string }
export interface UpdateEmployeeInput { id: string; displayName: string; locale: AccessLocale; roles: readonly AccessRole[]; active: boolean; expectedVersion: number; commandId: string }
export interface UpdateOwnProfileInput { displayName: string; locale: AccessLocale; expectedVersion: number; commandId: string }
export interface ChangePasswordInput { currentPassword: string; newPassword: string; commandId: string }

const employeeSql = `SELECT a.*, c.password_hash, c.version AS credential_version, c.must_change
  FROM employee_accounts a JOIN password_credentials c ON c.employee_id=a.id`;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const identifierPattern = /^[A-Za-z0-9_-]{8,128}$/;
const hasControlCharacters = (value: string) => Array.from(value).some(character => { const point = character.codePointAt(0)!; return point < 32 || point === 127; });
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const csrfFor = (token: string) => createHmac("sha256", token).update("ReSchuhe Studio OS CSRF v1").digest("base64url");
function one<T>(db: Sqlite, sql: string, ...values: Value[]): T | undefined { return db.prepare<Value[], T>(sql).get(...values); }
function many<T>(db: Sqlite, sql: string, ...values: Value[]): T[] { return db.prepare<Value[], T>(sql).all(...values); }
function execute(db: Sqlite, sql: string, ...values: Value[]) { return db.prepare(sql).run(...values); }
function fail(code: AccessErrorCode): never { throw new AccessError(code); }
function commandId(value: unknown): string { return typeof value === "string" && identifierPattern.test(value) ? value : fail("INVALID_INPUT"); }
function loginName(value: unknown): string {
  if (typeof value !== "string") return fail("INVALID_INPUT");
  const normalized = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,63}$/.test(normalized) ? normalized : fail("INVALID_INPUT");
}
function displayName(value: unknown): string {
  if (typeof value !== "string" || hasControlCharacters(value)) return fail("INVALID_INPUT");
  const result = value.trim();
  return result && Array.from(result).length <= 120 ? result : fail("INVALID_INPUT");
}
function locale(value: unknown): AccessLocale { return value === "de" || value === "ru" ? value : fail("INVALID_INPUT"); }
function roles(value: unknown): AccessRole[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > accessRoles.length
    || value.some(role => !accessRoles.includes(role)) || new Set(value).size !== value.length) return fail("INVALID_INPUT");
  return [...value].sort();
}
function expectedVersion(value: unknown): number { return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : fail("INVALID_INPUT"); }
function employeeRoles(db: Sqlite, employeeId: string): AccessRole[] { return many<{ role: AccessRole }>(db, "SELECT role FROM employee_roles WHERE employee_id=? ORDER BY role", employeeId).map(row => row.role); }
function employeeById(db: Sqlite, id: string): EmployeeRow | undefined { return one<EmployeeRow>(db, `${employeeSql} WHERE a.id=?`, id); }
function employeeView(db: Sqlite, employee: EmployeeRow): AccessEmployee {
  return { id: employee.id, login: employee.login, displayName: employee.display_name, locale: employee.locale,
    roles: employeeRoles(db, employee.id), active: employee.active === 1, version: employee.version, mustChangePassword: employee.must_change === 1 };
}
function mapError(error: unknown): AccessError {
  if (error instanceof AccessError) return error;
  if (typeof error === "object" && error !== null && "code" in error) {
    if (error.code === "SETUP_REQUIRED" || error.code === "SCHEMA_INCOMPATIBLE") return new AccessError(error.code);
  }
  return new AccessError("STORAGE_UNAVAILABLE");
}

/** Only leadership may stay signed in on the shared studio Mac; operators always enter their password. */
export function mayRememberSignIn(currentRoles: readonly AccessRole[]): boolean { return currentRoles.includes("Admin") || currentRoles.includes("Management"); }

function canResetStaffPassword(actor:AccessEmployee,target:AccessEmployee,ownerId:string|null) {
  if(!actor.roles.includes("Admin")||!target.active||actor.id===target.id||target.id===ownerId)return false;
  if(target.roles.includes("Admin"))return ownerId===actor.id;
  return !target.roles.includes("Management")||actor.roles.includes("Management");
}
/** Local employee access. Every protected method validates the current server session itself. */
/** F78: opaque profile tile ids hold for one server process only. */
const tileSecretHolder = globalThis as typeof globalThis & { __reschuheTileSecret?: Buffer };
function tileSecret() { return tileSecretHolder.__reschuheTileSecret ??= randomBytes(32); }

export function createStaffAccess(settings: DataSettings, options: StaffAccessOptions) {
  if (!options.runtimeInstanceId || options.runtimeInstanceId.length > 128) fail("INVALID_INPUT");
  const clock = options.now ?? Date.now;
  const policy: AccessPolicy = { ...DEVELOPMENT_ACCESS_POLICY, ...options.policy };
  if (Object.values(policy).some(value => !Number.isSafeInteger(value) || value <= 0)
    || policy.idleMs > policy.absoluteMs) fail("INVALID_INPUT");
  function now(): number { const value = clock(); return Number.isSafeInteger(value) && value >= 0 ? value : fail("STORAGE_UNAVAILABLE"); }
  function database<T>(action: (db: Sqlite, datasetId: string) => T): T {
    const connection = openAccessDatabase(settings);
    try { return action(connection.sqlite, connection.environment.datasetId); } finally { connection.close(); }
  }
  function readonlyDatabase<T>(action: (db: Sqlite, datasetId: string) => T): T {
    const connection = openReadonlyAccessDatabase(settings);
    try { return action(connection.sqlite, connection.environment.datasetId); } finally { connection.close(); }
  }
  // F78: tile ids are not employee ids; they change with every server start and cannot be kept outside.
  // Route handlers build a service per request, so the secret lives for the server process; the runtime id is mixed
  // in, so a tile id from an earlier run (or another runtime) never resolves.
  const tileId = (employeeId: string) => createHmac("sha256", tileSecret()).update(`${options.runtimeInstanceId}\0${employeeId}`).digest("base64url").slice(0, 22);
  function safeSync<T>(action: () => T): T { try { return action(); } catch (error) { throw mapError(error); } }
  async function safe<T>(action: () => T | Promise<T>): Promise<T> { try { return await action(); } catch (error) { throw mapError(error); } }
  function audit(db: Sqlite, event: string, actorId: string | null, targetId: string | null, reason = "CONFIRMED") {
    execute(db, "INSERT INTO access_security_events(id,occurred_at,event,actor_id,target_id,reason) VALUES(?,?,?,?,?,?)", randomUUID(), now(), event, actorId, targetId, reason);
  }
  function context(db: Sqlite, datasetId: string, token: string): SessionContext | null {
    if (!tokenPattern.test(token)) return null;
    const session = one<SessionRow>(db, "SELECT * FROM employee_sessions WHERE token_hash=?", digest(token));
    const time = now();
    if (!session || session.revoked_at !== null || session.dataset_id !== datasetId
      || session.runtime_instance_id !== options.runtimeInstanceId || time < session.issued_at
      || time >= session.absolute_expires_at || time >= session.idle_expires_at) return null;
    const employee = employeeById(db, session.employee_id);
    if (!employee || employee.active !== 1 || employee.auth_version !== session.auth_version) return null;
    const currentRoles = employeeRoles(db, employee.id);
    return { employee, session, roles: currentRoles, permissions: permissionsForRoles(currentRoles) };
  }
  function requireContext(db: Sqlite, datasetId: string, token: string, permission?: AccessPermission, allowMustChange = false, recent = false): SessionContext {
    const current = context(db, datasetId, token);
    if (!current) return fail("UNAUTHENTICATED");
    if (!allowMustChange && current.employee.must_change === 1) return fail("PASSWORD_CHANGE_REQUIRED");
    if (permission && !current.permissions.includes(permission)) return fail("FORBIDDEN");
    if (recent && now() - current.session.reauthenticated_at > policy.recentAuthenticationMs) return fail("REAUTHENTICATION_REQUIRED");
    return current;
  }
  // F73: the studio settings may only shorten the code ceilings of the access policy.
  // The setting (default 5 minutes since F78) shortens the 15-minute ceiling. A caller that fixes idleMs itself
  // (tests of other clocks) keeps it until the leadership has actually changed the setting.
  const explicitIdle = options.policy?.idleMs !== undefined;
  const idleMs = (db: Sqlite) => {
    const minutes = explicitIdle ? changedSetting(db, "security.idle-minutes") : idleMinutes(db);
    return minutes === null ? policy.idleMs : Math.min(policy.idleMs, Number(minutes) * 60_000);
  };
  const rememberedMs = (db: Sqlite) => { const days = changedSetting(db, "security.remembered-days"); return days === null ? policy.rememberedMs : Math.min(policy.rememberedMs, Number(days) * 24 * 60 * 60_000); };
  function sessionView(db: Sqlite, token: string, current: SessionContext): AccessSession {
    return { employee: employeeView(db, current.employee), permissions: current.employee.must_change === 1 ? ["profile:write"] : current.permissions, contextId: current.session.id,
      expiresAt: current.session.absolute_expires_at, idleExpiresAt: current.session.idle_expires_at, csrfToken: csrfFor(token),
      preferences: readPreferences(db, current.employee.id) };
  }
  function roleWrite(db: Sqlite, employeeId: string, grantedRoles: readonly AccessRole[]) {
    execute(db, "DELETE FROM employee_roles WHERE employee_id=?", employeeId);
    for (const role of grantedRoles) execute(db, "INSERT INTO employee_roles(employee_id,role) VALUES(?,?)", employeeId, role);
  }
  function createAccount(db: Sqlite, input: { login: string; displayName: string; locale: AccessLocale; roles: readonly AccessRole[] }, hash: string, mustChange: boolean): EmployeeRow {
    if (one(db, "SELECT id FROM employee_accounts WHERE login=?", input.login)) return fail("CONFLICT");
    const id = randomUUID(), time = now();
    execute(db, "INSERT INTO employee_accounts(id,login,display_name,locale,active,version,auth_version,created_at,updated_at) VALUES(?,?,?,?,1,1,1,?,?)", id, input.login, input.displayName, input.locale, time, time);
    execute(db, "INSERT INTO password_credentials(employee_id,password_hash,version,must_change,changed_at) VALUES(?,?,1,?,?)", id, hash, mustChange ? 1 : 0, time);
    roleWrite(db, id, input.roles);
    return employeeById(db, id) ?? fail("STORAGE_UNAVAILABLE");
  }
  function revokeEmployeeSessions(db: Sqlite, employeeId: string) {
    execute(db, "UPDATE employee_sessions SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL", now(), employeeId);
  }
  function storedCommand(db: Sqlite, actorId: string, operation: string, id: string, fingerprint: string): CommandRow | undefined {
    const previous = one<CommandRow>(db, "SELECT payload_digest,secret_verifier,response_json FROM access_commands WHERE actor_id=? AND operation=? AND command_id=?", actorId, operation, id);
    if (previous && previous.payload_digest !== fingerprint) return fail("CONFLICT");
    return previous;
  }
  function saveCommand(db: Sqlite, actorId: string, operation: string, id: string, fingerprint: string, response: unknown, verifier: string | null = null) {
    execute(db, "INSERT INTO access_commands(actor_id,operation,command_id,payload_digest,secret_verifier,response_json,created_at) VALUES(?,?,?,?,?,?,?)", actorId, operation, id, fingerprint, verifier, JSON.stringify(response), now());
  }
  function consumeBucket(db: Sqlite, id: string, windowMs: number, max: number): boolean {
    const time = now();
    const previous = one<{ window_started_at: number; attempts: number }>(db, "SELECT window_started_at,attempts FROM access_rate_buckets WHERE id=?", id);
    if (previous && time >= previous.window_started_at && time - previous.window_started_at < windowMs) {
      if (previous.attempts >= max) return false;
      execute(db, "UPDATE access_rate_buckets SET attempts=attempts+1,updated_at=? WHERE id=?", time, id);
    } else {
      execute(db, "INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES(?,?,1,?) ON CONFLICT(id) DO UPDATE SET window_started_at=excluded.window_started_at,attempts=1,updated_at=excluded.updated_at", id, time, time);
    }
    return true;
  }
  function signInPaused(db: Sqlite) {
    const pause = one<{ window_started_at: number }>(db, "SELECT window_started_at FROM access_rate_buckets WHERE id='screen:paused'");
    return !!pause && now() >= pause.window_started_at && now() - pause.window_started_at < policy.screenPauseMs;
  }
  /** Counts one wrong password on the sign-in screen; the limit pauses every password sign-in and tells the leadership. */
  function screenFailure(target: string) {
    database(db => db.transaction(() => {
      const time = now();
      const window = one<{ window_started_at: number; attempts: number }>(db, "SELECT window_started_at,attempts FROM access_rate_buckets WHERE id='screen:failures'");
      const fresh = !window || time < window.window_started_at || time - window.window_started_at >= policy.screenWindowMs;
      if (fresh) execute(db, "DELETE FROM access_rate_buckets WHERE id LIKE 'screen:target:%'");
      consumeBucket(db, "screen:failures", policy.screenWindowMs, Number.MAX_SAFE_INTEGER);
      execute(db, "INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES(?,?,1,?) ON CONFLICT(id) DO UPDATE SET attempts=attempts+1,updated_at=excluded.updated_at", `screen:target:${target}`, time, time);
      const attempts = one<{ attempts: number }>(db, "SELECT attempts FROM access_rate_buckets WHERE id='screen:failures'")!.attempts;
      if (attempts < policy.screenFailures) return;
      const targets = many<{ id: string; attempts: number }>(db, "SELECT substr(id,15) id,attempts FROM access_rate_buckets WHERE id LIKE 'screen:target:%'");
      const known = new Set(many<{ id: string }>(db, "SELECT id FROM employee_accounts").map(row => row.id));
      const pause: Omit<SignInPause, "at"> = { attempts, profiles: targets.filter(row => known.has(row.id)).map(row => row.id).sort(), unknown: targets.filter(row => !known.has(row.id)).reduce((sum, row) => sum + row.attempts, 0) };
      audit(db, "SignInPaused", null, null, JSON.stringify(pause));
      execute(db, "INSERT INTO access_rate_buckets(id,window_started_at,attempts,updated_at) VALUES('screen:paused',?,?,?) ON CONFLICT(id) DO UPDATE SET window_started_at=excluded.window_started_at,attempts=excluded.attempts,updated_at=excluded.updated_at", time, attempts, time);
      execute(db, "DELETE FROM access_rate_buckets WHERE id='screen:failures' OR id LIKE 'screen:target:%'");
    }).immediate());
  }
  function admitAttempt(operation: string, accountKey: string) {
    const admitted = database(db => db.transaction(() => {
      execute(db, "DELETE FROM access_rate_buckets WHERE updated_at<?", now() - Math.max(policy.accountWindowMs, policy.globalWindowMs, policy.screenWindowMs, policy.screenPauseMs, 60_000) * 2);
      // The screen pause stops password sign-in only; Touch ID resume and a signed-in person's own checks go on.
      if (operation === "login" && signInPaused(db)) return false;
      // An exhausted global budget must not allocate rows for arbitrarily rotating account names.
      const global = one<{ window_started_at: number; attempts: number }>(db, "SELECT window_started_at,attempts FROM access_rate_buckets WHERE id='global:credentials'");
      if (global && now() >= global.window_started_at && now() - global.window_started_at < policy.globalWindowMs && global.attempts >= policy.globalAttempts) return false;
      // Per-account denial happens before global consumption: one mistyped account cannot consume it indefinitely.
      if (!consumeBucket(db, `account:${operation}:${digest(accountKey)}`, policy.accountWindowMs, policy.accountAttempts)) return false;
      return consumeBucket(db, "global:credentials", policy.globalWindowMs, policy.globalAttempts);
    }).immediate());
    if (!admitted) fail("RATE_LIMITED");
  }
  function housekeeping(db: Sqlite) {
    const time = now();
    execute(db, "DELETE FROM access_security_events WHERE occurred_at<? AND event<>'AdministratorBootstrapped'", time - DEVELOPMENT_ACCESS_RETENTION.securityEventsMs);
    execute(db, "DELETE FROM access_commands WHERE created_at<?", time - DEVELOPMENT_ACCESS_RETENTION.commandsMs);
    execute(db, "DELETE FROM employee_sessions WHERE absolute_expires_at<? OR (revoked_at IS NOT NULL AND revoked_at<?)", time - DEVELOPMENT_ACCESS_RETENTION.expiredSessionsMs, time - DEVELOPMENT_ACCESS_RETENTION.expiredSessionsMs);
    execute(db, "DELETE FROM remembered_devices WHERE expires_at<? OR (revoked_at IS NOT NULL AND revoked_at<?)", time - DEVELOPMENT_ACCESS_RETENTION.expiredSessionsMs, time - DEVELOPMENT_ACCESS_RETENTION.expiredSessionsMs);
  }
  async function nativeWork<T>(action: () => Promise<T>): Promise<T> {
    const leaseId = randomUUID();
    const acquired = database(db => db.transaction(() => {
      housekeeping(db);
      execute(db, "DELETE FROM access_hash_leases WHERE expires_at<=?", now());
      if ((one<{ count: number }>(db, "SELECT COUNT(*) AS count FROM access_hash_leases")?.count ?? 0) >= 2) return false;
      execute(db, "INSERT INTO access_hash_leases(id,runtime_instance_id,started_at,expires_at) VALUES(?,?,?,?)", leaseId, options.runtimeInstanceId, now(), now() + 30_000);
      return true;
    }).immediate());
    if (!acquired) return fail("RATE_LIMITED");
    try { return await action(); } finally { database(db => execute(db, "DELETE FROM access_hash_leases WHERE id=?", leaseId)); }
  }
  function failureAudit() {
    database(db => db.transaction(() => {
      if (consumeBucket(db, "audit:credential-failure", 60_000, 1)) audit(db, "LoginFailed", null, null, "INVALID_CREDENTIALS");
    }).immediate());
  }
  async function verifyExistingCommand(command: CommandRow, password?: string) {
    if (command.secret_verifier && (password === undefined || !await nativeWork(() => verifyPassword(command.secret_verifier!, password)))) fail("CONFLICT");
  }

  function cameraScope(current:SessionContext) {
    const full=current.permissions.includes('staff:manage');
    if(!full && !current.permissions.includes('staff:operator-access'))return fail('FORBIDDEN');
    return full;
  }
  return {
    cameraDevices:(token:string)=>safe(()=>readonlyDatabase((db,datasetId)=>db.transaction(()=>{
      return listCameras(db,cameraScope(requireContext(db,datasetId,token)));
    }).deferred())),
    changeCamera:(token:string,input:{employee:string;label:string;pem:string}|{fingerprint:string})=>safe(()=>database((db,datasetId)=>db.transaction(()=>{
      const current=requireContext(db,datasetId,token,undefined,false,true);
      const full=cameraScope(current);
      if('pem' in input)bindCamera(db,full,current.employee.id,now(),input.employee,input.label,input.pem);
      else revokeCamera(db,full,current.employee.id,now(),input.fingerprint);
      return listCameras(db,full);
    }).immediate())),
    /** Shared business guard: authorization is part of the caller's existing SQLite transaction. */
    authorizeInTransaction: (db: Sqlite, datasetId: string, token: string, permission: AccessPermission) => safeSync(() => {
      if (!db.inTransaction) return fail("STORAGE_UNAVAILABLE");
      const current = requireContext(db, datasetId, token, permission);
      return { employeeId: current.employee.id, contextId: current.session.id };
    }),
    getSetupState: () => safeSync(() => readonlyDatabase(db => ({ bootstrapped: one<{ bootstrap_completed: number }>(db, "SELECT bootstrap_completed FROM application_metadata WHERE singleton=1")?.bootstrap_completed === 1 }))),
    bootstrapAdministrator: (input: BootstrapAdministratorInput) => safe(async () => {
      const normalized = { login: loginName(input.login), displayName: displayName(input.displayName), locale: locale(input.locale), roles: roles(input.roles) };
      if (!normalized.roles.includes("Admin")) fail("INVALID_INPUT");
      validateNewPassword(input.password);
      database(db => { if (one<{ bootstrap_completed: number }>(db, "SELECT bootstrap_completed FROM application_metadata WHERE singleton=1")?.bootstrap_completed !== 0 || one(db, "SELECT id FROM employee_accounts LIMIT 1")) fail("ALREADY_BOOTSTRAPPED"); });
      const hash = await nativeWork(() => hashPassword(input.password));
      return database(db => db.transaction(() => {
        if (one<{ bootstrap_completed: number }>(db, "SELECT bootstrap_completed FROM application_metadata WHERE singleton=1")?.bootstrap_completed !== 0 || one(db, "SELECT id FROM employee_accounts LIMIT 1")) return fail("ALREADY_BOOTSTRAPPED");
        const created = createAccount(db, normalized, hash, false);
        execute(db, "UPDATE application_metadata SET bootstrap_completed=1 WHERE singleton=1 AND bootstrap_completed=0");
        audit(db, "AdministratorBootstrapped", created.id, created.id);
        return employeeView(db, created);
      }).immediate());
    }),
    /** F78: what the sign-in screen may show before anyone signs in — names and "on shift", nothing else. */
    /**
     * F78 (owner 11.12.2026): the leadership ends a sign-in pause early, with a reason, so a whole front desk is not
     * locked out for ten minutes. The thresholds stay; the clearing is written to the security log.
     */
    clearSignInPause: (token: string, input: { reason: string }) => safe(() => database((db, datasetId) => db.transaction(() => {
      const current = requireContext(db, datasetId, token, "settings:studio");
      const reason = typeof input.reason === "string" ? input.reason.trim() : "";
      if (reason.length < 1 || reason.length > 500) return fail("INVALID_INPUT");
      if (!signInPaused(db)) return { cleared: false };
      const pausedAt = one<{ window_started_at: number }>(db, "SELECT window_started_at FROM access_rate_buckets WHERE id='screen:paused'")!.window_started_at;
      execute(db, "DELETE FROM access_rate_buckets WHERE id IN ('screen:paused','screen:failures') OR id LIKE 'screen:target:%'");
      audit(db, "SignInPauseCleared", current.employee.id, null, JSON.stringify({ pausedAt, reason }));
      return { cleared: true };
    }).immediate())),
    /** F78: whether password sign-in is paused right now, and until when (for the leadership's "Attention" block). */
    signInPause: () => safeSync(() => readonlyDatabase(db => {
      const pause = one<{ window_started_at: number }>(db, "SELECT window_started_at FROM access_rate_buckets WHERE id='screen:paused'");
      return pause && signInPaused(db) ? { since: pause.window_started_at, until: pause.window_started_at + policy.screenPauseMs } : null;
    })),
    signInScreen: (remembered: readonly string[] = []) => safeSync(() => readonlyDatabase((db): SignInScreen => db.transaction(() => {
      if (one<{ bootstrap_completed: number }>(db, "SELECT bootstrap_completed FROM application_metadata WHERE singleton=1")?.bootstrap_completed !== 1 || !tileSignIn(db)) return { mode: "login" as const, idleMinutes: idleMinutes(db), profiles: [] };
      const onShift = new Set(teamNow(db).map(member => member.id)), mine = new Set(remembered), ending = shiftsEnding(db, now());
      return { mode: "tiles" as const, idleMinutes: idleMinutes(db), profiles: profileTiles(db).map(person => ({ tileId: tileId(person.id), name: person.name, onShift: onShift.has(person.id), ending: ending.has(person.id), remembered: mine.has(person.id) ? person.id : null })) };
    }).deferred())),
    login: (input: { login?: string; tileId?: string; password: string }) => safe(async () => {
      if (!isPasswordInput(input.password) || (input.login === undefined) === (input.tileId === undefined)) return fail("INVALID_INPUT");
      if (input.tileId !== undefined && !/^[A-Za-z0-9_-]{22}$/.test(input.tileId)) return fail("INVALID_INPUT");
      database(db => { if (one<{ bootstrap_completed: number }>(db, "SELECT bootstrap_completed FROM application_metadata WHERE singleton=1")?.bootstrap_completed !== 1) fail("SETUP_REQUIRED"); });
      // A tile resolves to its employee's login, so both ways share one per-account limit.
      const tileLogin = input.tileId === undefined ? undefined : readonlyDatabase(db => tileSignIn(db)
        ? profileTiles(db).filter(person => tileId(person.id) === input.tileId).map(person => one<{ login: string }>(db, "SELECT login FROM employee_accounts WHERE id=?", person.id)!.login)[0] : undefined);
      const normalized = input.login !== undefined ? loginName(input.login) : tileLogin ?? `tile:${input.tileId}`;
      admitAttempt("login", normalized);
      const candidate = input.login === undefined && !tileLogin ? undefined : readonlyDatabase(db => one<EmployeeRow>(db, `${employeeSql} WHERE a.login=?`, normalized));
      const valid = await nativeWork(() => verifyPassword(candidate?.password_hash ?? DUMMY_PASSWORD_HASH, input.password));
      const result = database((db, datasetId) => db.transaction(() => {
        const current = candidate ? employeeById(db, candidate.id) : undefined;
        if (!valid || !current || !candidate || current.active !== 1 || current.auth_version !== candidate.auth_version || current.credential_version !== candidate.credential_version) return null;
        const token = randomBytes(32).toString("base64url"), time = now(), id = randomUUID();
        execute(db, "INSERT INTO employee_sessions(id,token_hash,employee_id,dataset_id,runtime_instance_id,auth_version,issued_at,last_activity_at,absolute_expires_at,idle_expires_at,reauthenticated_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)", id, digest(token), current.id, datasetId, options.runtimeInstanceId, current.auth_version, time, time, time + policy.absoluteMs, time + idleMs(db), time);
        execute(db, "DELETE FROM access_rate_buckets WHERE id=?", `account:login:${digest(normalized)}`);
        audit(db, "LoginSucceeded", current.id, current.id);
        const currentContext = context(db, datasetId, token) ?? fail("STORAGE_UNAVAILABLE");
        return { token, session: sessionView(db, token, currentContext) };
      }).immediate());
      if (!result) { failureAudit(); screenFailure(candidate?.id ?? `unknown:${digest(normalized).slice(0, 16)}`); return fail("INVALID_CREDENTIALS"); }
      return result;
    }),
    /** Issues a device token for this Mac right after a password sign-in (recent authentication). */
    rememberSignIn: (token: string) => safe(() => database((db, datasetId) => db.transaction(() => {
      const current = requireContext(db, datasetId, token, undefined, false, true);
      if (!mayRememberSignIn(current.roles)) return fail("FORBIDDEN");
      const deviceToken = randomBytes(32).toString("base64url"), time = now(), lifetime = rememberedMs(db);
      // One remembered sign-in per employee: a new one replaces the previous one.
      execute(db, "UPDATE remembered_devices SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL", time, current.employee.id);
      execute(db, "INSERT INTO remembered_devices(id,employee_id,dataset_id,token_hash,previous_token_hash,auth_version,created_at,expires_at,last_used_at,revoked_at) VALUES(?,?,?,?,NULL,?,?,?,?,NULL)",
        randomUUID(), current.employee.id, datasetId, digest(deviceToken), current.employee.auth_version, time, time + lifetime, time);
      audit(db, "SignInRemembered", current.employee.id, current.employee.id, "THIS_MAC");
      return { deviceToken, expiresAt: time + lifetime };
    }).immediate())),
    /** Exchanges a remembered device token for a new session and rotates the device token. */
    resumeRememberedSignIn: (deviceToken: string) => safe(() => {
      if (!tokenPattern.test(deviceToken)) return fail("INVALID_CREDENTIALS");
      database(db => { if (one<{ bootstrap_completed: number }>(db, "SELECT bootstrap_completed FROM application_metadata WHERE singleton=1")?.bootstrap_completed !== 1) fail("SETUP_REQUIRED"); });
      admitAttempt("remembered", deviceToken);
      const result = database((db, datasetId) => db.transaction(() => {
        const hash = digest(deviceToken), time = now();
        const row = one<RememberedRow>(db, "SELECT * FROM remembered_devices WHERE token_hash=?", hash);
        if (!row) {
          // A rotated-out token presented again means a copy exists elsewhere: end that remembered sign-in.
          const reused = one<RememberedRow>(db, "SELECT * FROM remembered_devices WHERE previous_token_hash=? AND revoked_at IS NULL", hash);
          if (reused) { execute(db, "UPDATE remembered_devices SET revoked_at=? WHERE id=?", time, reused.id); audit(db, "RememberedSignInEnded", null, reused.employee_id, "REUSED_TOKEN"); }
          return null;
        }
        const employee = employeeById(db, row.employee_id);
        const currentRoles = employee ? employeeRoles(db, employee.id) : [];
        // F73: a shorter period in the studio settings also ends remembered sign-ins given before the change.
        if (row.revoked_at !== null || row.dataset_id !== datasetId || time < row.created_at || time >= row.expires_at || time >= row.created_at + rememberedMs(db) || !employee || employee.active !== 1
          || employee.auth_version !== row.auth_version || employee.must_change === 1 || !mayRememberSignIn(currentRoles)) {
          if (row.revoked_at === null) { execute(db, "UPDATE remembered_devices SET revoked_at=? WHERE id=?", time, row.id); audit(db, "RememberedSignInEnded", null, row.employee_id, "NO_LONGER_VALID"); }
          return null;
        }
        const nextDeviceToken = randomBytes(32).toString("base64url");
        execute(db, "UPDATE remembered_devices SET previous_token_hash=token_hash,token_hash=?,last_used_at=? WHERE id=?", digest(nextDeviceToken), time, row.id);
        const token = randomBytes(32).toString("base64url"), id = randomUUID();
        // reauthenticated_at=0: sensitive operations still ask for the password.
        execute(db, "INSERT INTO employee_sessions(id,token_hash,employee_id,dataset_id,runtime_instance_id,auth_version,issued_at,last_activity_at,absolute_expires_at,idle_expires_at,reauthenticated_at,revoked_at) VALUES(?,?,?,?,?,?,?,?,?,?,0,NULL)", id, digest(token), employee.id, datasetId, options.runtimeInstanceId, employee.auth_version, time, time, time + policy.absoluteMs, time + idleMs(db));
        execute(db, "DELETE FROM access_rate_buckets WHERE id=?", `account:remembered:${hash}`);
        audit(db, "RememberedSignIn", employee.id, employee.id, "TOUCH_ID_THIS_MAC");
        const currentContext = context(db, datasetId, token) ?? fail("STORAGE_UNAVAILABLE");
        return { token, deviceToken: nextDeviceToken, session: sessionView(db, token, currentContext) };
      }).immediate());
      if (!result) { failureAudit(); return fail("INVALID_CREDENTIALS"); }
      return result;
    }),
    getSession: (token: string, { touch = false }: { touch?: boolean } = {}) => safeSync(() => (touch ? database : readonlyDatabase)((db, datasetId) => {
      const action = () => {
        const current = context(db, datasetId, token);
        if (!current) return null;
        // F78: "Continue" in the lock warning must extend even a 1-minute idle time; touches stay rare for longer ones.
        if (touch && now() - current.session.last_activity_at >= Math.min(60_000, idleMs(db) / 4)) {
          current.session.last_activity_at = now();
          current.session.idle_expires_at = Math.min(current.session.absolute_expires_at, now() + idleMs(db));
          execute(db, "UPDATE employee_sessions SET last_activity_at=?,idle_expires_at=? WHERE id=?", current.session.last_activity_at, current.session.idle_expires_at, current.session.id);
        }
        return sessionView(db, token, current);
      };
      return touch ? db.transaction(action).immediate() : db.transaction(action).deferred();
    })),
    logout: (token: string, { keepRemembered = false }: { keepRemembered?: boolean } = {}) => safe(() => database((db, datasetId) => db.transaction(() => {
      const current = context(db, datasetId, token);
      if (!current) return;
      execute(db, "UPDATE employee_sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL", now(), current.session.id);
      // An explicit sign-out also ends the remembered sign-in on this Mac; "switch person" and the lock keep it (F78).
      if (!keepRemembered) execute(db, "UPDATE remembered_devices SET revoked_at=? WHERE employee_id=? AND revoked_at IS NULL", now(), current.employee.id);
      audit(db, "LogoutCompleted", current.employee.id, current.employee.id, keepRemembered ? "SWITCH" : "CONFIRMED");
    }).immediate())),
    reauthenticate: (token: string, currentPassword: string) => safe(async () => {
      if (!isPasswordInput(currentPassword)) return fail("INVALID_INPUT");
      const before = readonlyDatabase((db, datasetId) => db.transaction(() => requireContext(db, datasetId, token)).deferred());
      admitAttempt("reauthenticate", before.employee.id);
      const valid = await nativeWork(() => verifyPassword(before.employee.password_hash, currentPassword));
      if (!valid) { failureAudit(); return fail("INVALID_CREDENTIALS"); }
      return database((db, datasetId) => db.transaction(() => {
        const current = requireContext(db, datasetId, token);
        if (current.employee.credential_version !== before.employee.credential_version) return fail("CONFLICT");
        execute(db, "UPDATE employee_sessions SET reauthenticated_at=?,last_activity_at=?,idle_expires_at=? WHERE id=?", now(), now(), Math.min(current.session.absolute_expires_at, now() + idleMs(db)), current.session.id);
        audit(db, "IdentityReconfirmed", current.employee.id, current.employee.id);
        return sessionView(db, token, requireContext(db, datasetId, token));
      }).immediate());
    }),
    changeOwnPassword: (token: string, input: ChangePasswordInput) => safe(async () => {
      const id = commandId(input.commandId);
      if (!isPasswordInput(input.currentPassword)) return fail("INVALID_INPUT");
      validateNewPassword(input.newPassword);
      if (input.currentPassword === input.newPassword) return fail("INVALID_INPUT");
      const before = readonlyDatabase((db, datasetId) => db.transaction(() => requireContext(db, datasetId, token, "profile:write", true)).deferred());
      const fingerprint = digest(JSON.stringify({ employeeId: before.employee.id }));
      const previous = readonlyDatabase(db => storedCommand(db, before.employee.id, "password", id, fingerprint));
      if (previous) {
        await verifyExistingCommand(previous, input.newPassword);
        readonlyDatabase((db, datasetId) => db.transaction(() => requireContext(db, datasetId, token, "profile:write", true)).deferred());
        return;
      }
      admitAttempt("password", before.employee.id);
      const valid = await nativeWork(() => verifyPassword(before.employee.password_hash, input.currentPassword));
      if (!valid) { failureAudit(); return fail("INVALID_CREDENTIALS"); }
      const hash = await nativeWork(() => hashPassword(input.newPassword));
      database((db, datasetId) => db.transaction(() => {
        const current = requireContext(db, datasetId, token, "profile:write", true);
        if (current.employee.credential_version !== before.employee.credential_version) return fail("CONFLICT");
        if (storedCommand(db, current.employee.id, "password", id, fingerprint)) return fail("CONFLICT");
        replacePassword(db,current.employee.id,hash,false,now());
        saveCommand(db, current.employee.id, "password", id, fingerprint, null, hash);
        audit(db, "PasswordChanged", current.employee.id, current.employee.id, "ALL_SESSIONS_REVOKED");
      }).immediate());
    }),
    resetStaffPassword: (token:string,input:{id:string;password:string;expectedVersion:number;commandId:string}) => safe(async () => {
      const targetId=commandId(input.id), id=commandId(input.commandId), version=expectedVersion(input.expectedVersion);
      validateNewPassword(input.password);
      const fingerprint=digest(JSON.stringify([targetId,version]));
      function inspect(db:Sqlite,datasetId:string) {
        const actor=requireContext(db,datasetId,token,"staff:manage",false,true).employee;
        const target=employeeById(db,targetId);
        if (!target || !canResetStaffPassword(employeeView(db,actor),employeeView(db,target),recoveryOwnerId(db))) return fail("FORBIDDEN");
        const previous=storedCommand(db,actor.id,"reset-staff-password",id,fingerprint);
        if (!previous && target.version!==version) return fail("CONFLICT");
        return {actor,target,previous};
      }
      const before=readonlyDatabase((db,ds)=>db.transaction(()=>inspect(db,ds)).deferred());
      if(before.previous) {
        await verifyExistingCommand(before.previous,input.password);
        readonlyDatabase((db,ds)=>db.transaction(()=>inspect(db,ds)).deferred());
        return;
      }
      const hash=await nativeWork(()=>hashPassword(input.password));
      database((db,ds)=>db.transaction(()=>{
        const {actor,target,previous}=inspect(db,ds);
        if(previous)return fail("CONFLICT");
        replacePassword(db,target.id,hash,true,now());
        saveCommand(db,actor.id,"reset-staff-password",id,fingerprint,null,hash);
        audit(db,"StaffPasswordReset",actor.id,target.id,"TEMPORARY_PASSWORD_SESSIONS_REVOKED");
      }).immediate());
    }),
    updateOwnProfile: (token: string, input: UpdateOwnProfileInput) => safe(() => {
      const normalized = { displayName: displayName(input.displayName), locale: locale(input.locale), expectedVersion: expectedVersion(input.expectedVersion) };
      const id = commandId(input.commandId), fingerprint = digest(JSON.stringify(normalized));
      return database((db, datasetId) => db.transaction(() => {
        const current = requireContext(db, datasetId, token, "profile:write", true);
        const previous = storedCommand(db, current.employee.id, "profile", id, fingerprint);
        if (!previous) {
          if (current.employee.version !== normalized.expectedVersion) return fail("CONFLICT");
          execute(db, "UPDATE employee_accounts SET display_name=?,locale=?,version=version+1,updated_at=? WHERE id=? AND version=?", normalized.displayName, normalized.locale, now(), current.employee.id, normalized.expectedVersion);
          saveCommand(db, current.employee.id, "profile", id, fingerprint, null);
          audit(db, "ProfileChanged", current.employee.id, current.employee.id, "CONFIRMED_PROFILE_VERSION");
        }
        return sessionView(db, token, requireContext(db, datasetId, token, "profile:write", true));
      }).immediate());
    }),
    listEmployees: (token: string, scope: "all" | "operators" = "all") => safe(() => readonlyDatabase((db, datasetId) => db.transaction(() => {
      const current=requireContext(db, datasetId, token, scope === "all" ? "staff:read" : "staff:operator-access");
      const employees=many<EmployeeRow>(db,`${employeeSql} ORDER BY a.login`).map(row=>employeeView(db,row));
      if(scope!=="all")return employees.filter(employee=>hasOnlyOperatorRoles(employee.roles));
      const ownerId=recoveryOwnerId(db),actor=employeeView(db,current.employee);
      return employees.map(employee=>({...employee,canIssueTemporaryPassword:canResetStaffPassword(actor,employee,ownerId)}));
    }).deferred())),
    createEmployee: (token: string, input: CreateEmployeeInput) => safe(async () => {
      const normalized = { login: loginName(input.login), displayName: displayName(input.displayName), locale: locale(input.locale), roles: roles(input.roles) };
      const id = commandId(input.commandId), fingerprint = digest(JSON.stringify(normalized));
      validateNewPassword(input.password);
      const before = readonlyDatabase((db, datasetId) => db.transaction(() => requireContext(db, datasetId, token, "staff:manage", false, true)).deferred());
      const previous = readonlyDatabase(db => storedCommand(db, before.employee.id, "create", id, fingerprint));
      if (previous) {
        await verifyExistingCommand(previous, input.password);
        return readonlyDatabase((db, datasetId) => db.transaction(() => {
          requireContext(db, datasetId, token, "staff:manage", false, true);
          return JSON.parse(previous.response_json) as AccessEmployee;
        }).deferred());
      }
      const hash = await nativeWork(() => hashPassword(input.password));
      const result = database((db, datasetId) => db.transaction(() => {
        const current = requireContext(db, datasetId, token, "staff:manage", false, true);
        const repeated = storedCommand(db, current.employee.id, "create", id, fingerprint);
        if (repeated) return { kind: "repeat" as const, command: repeated };
        const created = createAccount(db, normalized, hash, true);
        const view = employeeView(db, created);
        saveCommand(db, current.employee.id, "create", id, fingerprint, view, hash);
        audit(db, "EmployeeCreated", current.employee.id, created.id, "TEMPORARY_PASSWORD_REQUIRES_CHANGE");
        return { kind: "created" as const, view };
      }).immediate());
      if (result.kind === "repeat") {
        await verifyExistingCommand(result.command, input.password);
        return readonlyDatabase((db, datasetId) => db.transaction(() => {
          requireContext(db, datasetId, token, "staff:manage", false, true);
          return JSON.parse(result.command.response_json) as AccessEmployee;
        }).deferred());
      }
      return result.view;
    }),
    updateEmployee: (token: string, input: UpdateEmployeeInput) => safe(() => {
      const normalized = { id: commandId(input.id), displayName: displayName(input.displayName), locale: locale(input.locale), roles: roles(input.roles), active: input.active, expectedVersion: expectedVersion(input.expectedVersion) };
      if (typeof normalized.active !== "boolean") return fail("INVALID_INPUT");
      const id = commandId(input.commandId), fingerprint = digest(JSON.stringify(normalized));
      return database((db, datasetId) => db.transaction(() => {
        const current = requireContext(db, datasetId, token, undefined, false, true);
        const fullAccess = current.permissions.includes("staff:manage");
        if (!fullAccess && !current.permissions.includes("staff:operator-access")) return fail("FORBIDDEN");
        const target = employeeById(db, normalized.id);
        if (!target) return fail(fullAccess ? "CONFLICT" : "FORBIDDEN");
        const previousRoles = employeeRoles(db, target.id);
        if (!fullAccess && (!hasOnlyOperatorRoles(previousRoles) || !hasOnlyOperatorRoles(normalized.roles)
          || normalized.displayName !== target.display_name || normalized.locale !== target.locale)) return fail("FORBIDDEN");
        const previous = storedCommand(db, current.employee.id, "update", id, fingerprint);
        if (previous) return JSON.parse(previous.response_json) as AccessEmployee;
        if (target.version !== normalized.expectedVersion) return fail("CONFLICT");
        const accessChanged = target.active !== Number(normalized.active) || JSON.stringify(previousRoles) !== JSON.stringify(normalized.roles);
        if (target.active === 1 && target.must_change === 0 && previousRoles.includes("Admin") && (!normalized.active || !normalized.roles.includes("Admin"))) {
          const remaining = one<{ count: number }>(db, `SELECT COUNT(DISTINCT a.id) AS count FROM employee_accounts a JOIN employee_roles r ON r.employee_id=a.id JOIN password_credentials c ON c.employee_id=a.id WHERE a.active=1 AND c.must_change=0 AND r.role='Admin' AND a.id<>?`, target.id)?.count ?? 0;
          if (remaining === 0) return fail("LAST_ADMINISTRATOR");
        }
        execute(db, "UPDATE employee_accounts SET display_name=?,locale=?,active=?,version=version+1,auth_version=auth_version+?,updated_at=? WHERE id=? AND version=?", normalized.displayName, normalized.locale, Number(normalized.active), accessChanged ? 1 : 0, now(), target.id, normalized.expectedVersion);
        roleWrite(db, target.id, normalized.roles);
        if (accessChanged) revokeEmployeeSessions(db, target.id);
        if (!normalized.active) execute(db,"UPDATE camera_devices SET revoked_at=?,revoked_by=? WHERE employee_id=? AND revoked_at IS NULL",now(),current.employee.id,target.id);
        const updated = employeeById(db, target.id) ?? fail("STORAGE_UNAVAILABLE"), view = employeeView(db, updated);
        saveCommand(db, current.employee.id, "update", id, fingerprint, view);
        audit(db, "EmployeeChanged", current.employee.id, target.id, `${accessChanged ? "ACCESS_CHANGED" : "PROFILE_CHANGED"}_VERSION_${updated.version}`);
        return view;
      }).immediate());
    }),
    listSecurityEvents: (token: string, { limit = 50 }: { limit?: number } = {}) => safe(() => {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return fail("INVALID_INPUT");
      return readonlyDatabase((db, datasetId) => db.transaction(() => {
        requireContext(db, datasetId, token, "security:read");
        return many<{ id: string; occurred_at: number; event: string; actor_id: string | null; target_id: string | null; reason: string }>(db, "SELECT id,occurred_at,event,actor_id,target_id,reason FROM access_security_events ORDER BY occurred_at DESC,id DESC LIMIT ?", limit)
          .map(row => ({ id: row.id, occurredAt: row.occurred_at, event: row.event, actorId: row.actor_id, targetId: row.target_id, reason: row.reason } satisfies SecurityEventView));
      }).deferred());
    }),
  };
}

export type StaffAccessService = ReturnType<typeof createStaffAccess>;
