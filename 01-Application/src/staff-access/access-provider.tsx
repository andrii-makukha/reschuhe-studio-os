"use client";

import { menuPreferences, themePreferences } from "@/settings/settings-registry";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { useLocalization } from "@/localization/localization-provider";
import { getStoredLocalePreference } from "@/localization/locale-preference";
import { WorkspaceProvider, type PublicSystemStatus } from "@/workspaces/workspace-provider";
import { ResponsibilityProvider } from "@/processing/responsibility-provider";
import { PricingWorkspaceProvider } from "@/service-pricing/pricing-workspace-provider";
import { OrderWorkspaceProvider } from "@/order-workspace/order-workspace-provider";
import { CustomerWorkspaceProvider } from "@/customer-workspace/customer-workspace-provider";
import { AccessScreen } from "./access-screen";
import { accessInvalidatedEvent, businessTransportSuspendEvent } from "./access-events";
import { collectDrafts, setRestoredDrafts } from "./draft-parking";
import { forgetRemembered, macKeychainAvailable, replaceRemembered, storeRemembered, unlockRemembered, type RememberedEntry } from "./mac-keychain";
import { hasAccessPermission, permissionsForRoles, type AccessRole, type AccessApiResponse, type AccessErrorCode, type AccessLocale, type AccessPermission, type AccessSession, type SessionState } from "./access-contract";

export class AccessRequestError extends Error {
  constructor(readonly code: AccessErrorCode | "INVALID_REQUEST", readonly transient = false) { super(code); this.name = "AccessRequestError"; }
}
export function accessErrorCode(error: unknown): AccessErrorCode | "INVALID_REQUEST" {
  return error instanceof AccessRequestError ? error.code : "STORAGE_UNAVAILABLE";
}
type Operation = "bind-camera" | "revoke-camera" | "reauthenticate" | "change-password" | "profile" | "create-employee" | "update-employee" | "reset-staff-password" | "activity";
type Resource = "camera-devices" | "employees" | "operators" | "security-events";
export type AccessNotice = "expired" | "signedOut" | "locked" | "draftsRestored" | "passwordChanged" | "localeSaved" | null;
/** F78: a tile id (never the employee id) or a login name. */
export type SignInCredential = { readonly login: string } | { readonly tileId: string };
type AccessState = {
  session: AccessSession | null;
  status: "loading" | "ready" | "unavailable";
  setupRequired: boolean;
  notice: AccessNotice;
  error: AccessErrorCode | "INVALID_REQUEST" | null;
  localePending: boolean;
  transportSuspended: boolean;
  refresh: () => Promise<void>;
  /** remember: Touch ID prompt text; only Admin and Management in the Mac app are remembered. */
  login: (credential: SignInCredential, password: string, remember?: { reason: string }) => Promise<void>;
  /** F78: "switch employee" and the automatic lock — keeps the shift, the drafts (for this employee) and Touch ID. */
  lock: (reason: "idle" | "switch") => Promise<void>;
  /** F78: the lock is near; the end time of the session the warning belongs to, or null. */
  idleWarningUntil: number | null;
  stayActive: () => Promise<void>;
  /** false when Touch ID was cancelled or no token is stored. */
  resumeRemembered: (entry: RememberedEntry, reason: string) => Promise<boolean>;
  logout: () => Promise<void>;
  revealRecovery: () => Promise<void>;
  changeLocale: (locale: AccessLocale) => Promise<void>;
  mutate: <T>(operation: Operation, body: object) => Promise<T>;
  read: <T>(resource: Resource) => Promise<T>;
  hasPermission: (permission: AccessPermission) => boolean;
  clearNotice: () => void;
};
const Context = createContext<AccessState | null>(null);

/** Malformed session responses never authorize restoration of retained business RAM. */
function validSessionState(value: unknown): value is SessionState {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  if (typeof data.setupRequired !== "boolean" || typeof data.loginCsrfToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(data.loginCsrfToken)) return false;
  if (data.session === null) return true;
  if (!data.session || typeof data.session !== "object") return false;
  const session = data.session as Record<string, unknown>, employee = session.employee;
  if (typeof session.contextId !== "string" || !/^[0-9a-f-]{36}$/i.test(session.contextId) || typeof session.csrfToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(session.csrfToken) || !Number.isSafeInteger(session.expiresAt) || !Number.isSafeInteger(session.idleExpiresAt) || !Array.isArray(session.permissions) || !session.permissions.every(permission => typeof permission === "string") || !employee || typeof employee !== "object") return false;
  // F73: the employee's own view arrives with the session; an unknown value is refused like any malformed field.
  const preferences = session.preferences as Record<string, unknown> | null | undefined;
  if (!preferences || !themePreferences.includes(preferences.theme as never) || !menuPreferences.includes(preferences.menu as never) || !Number.isSafeInteger(preferences.version)) return false;
  const person = employee as Record<string, unknown>;
  if (data.setupRequired || typeof person.id !== "string" || !/^[0-9a-f-]{36}$/i.test(person.id) || typeof person.login !== "string" || !person.login || typeof person.displayName !== "string" || !person.displayName || (person.locale !== "de" && person.locale !== "ru") || typeof person.mustChangePassword !== "boolean" || person.active !== true || typeof person.version !== "number" || !Number.isSafeInteger(person.version) || person.version < 1 || !Array.isArray(person.roles) || person.roles.length < 1 || !person.roles.every(role => ["Admin", "Management", "Reception", "ProcessingEmployee"].includes(role))) return false;
  const expectedPermissions: readonly AccessPermission[] = person.mustChangePassword ? ["profile:write"] : permissionsForRoles(person.roles as AccessRole[]);
  const expectedPermissionSet = new Set<string>(expectedPermissions);
  return session.permissions.length === expectedPermissions.length && new Set(session.permissions).size === expectedPermissions.length && session.permissions.every(permission => expectedPermissionSet.has(permission));
}

function mayRememberSignIn(session: AccessSession): boolean {
  return !session.employee.mustChangePassword && (session.employee.roles.includes("Admin") || session.employee.roles.includes("Management"));
}

/** F78: this tab's unsaved form input goes to the server for its employee; a failure never stops the lock. */
async function parkOwnDrafts(csrfToken: string) {
  const drafts = collectDrafts();
  if (!Object.keys(drafts).length) return;
  try { await fetchAccess<{ parked: boolean }>("park-drafts", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken }, body: JSON.stringify({ path: window.location.pathname + window.location.search, drafts }) }); }
  catch { /* an expired session cannot keep drafts; the lock still happens */ }
}
/**
 * F78 (owner 11.12.2026): before a lock, every other open tab of the same person parks its input. Tabs answer within
 * 150 ms that they heard the lock, then report when their drafts are parked; the lock waits for them, at most 2 s.
 */
function otherTabsParked(connection: BroadcastChannel | null, contextId: string) {
  return new Promise<void>(resolve => {
    if (!connection) return resolve();
    const lockId = crypto.randomUUID(), waiting = new Set<string>();
    let listening = true, finished = false;
    const done = () => { if (finished) return; finished = true; connection.removeEventListener("message", listener); clearTimeout(limit); resolve(); };
    const listener = (event: MessageEvent) => {
      const data = event.data as { type?: string; lockId?: string; tab?: string } | null;
      if (data?.lockId !== lockId || typeof data.tab !== "string") return;
      if (data.type === "lock-ack" && listening) waiting.add(data.tab);
      else if (data.type === "lock-parked") { waiting.delete(data.tab); if (!listening && waiting.size === 0) done(); }
    };
    connection.addEventListener("message", listener);
    const limit = setTimeout(done, 2_000);
    setTimeout(() => { listening = false; if (waiting.size === 0) done(); }, 150);
    try { connection.postMessage({ type: "lock-intent", contextId, lockId }); } catch { done(); }
  });
}
async function fetchAccess<T>(resource: string, init?: RequestInit): Promise<T> {
  try {
    const response = await fetch(`/api/staff-access/${resource}`, { ...init, credentials: "same-origin", cache: "no-store", redirect: "error", signal: init?.signal ?? AbortSignal.timeout(15_000) });
    const body = await response.json() as AccessApiResponse<T>;
    if (!body || typeof body !== "object" || typeof body.ok !== "boolean") throw new AccessRequestError("STORAGE_UNAVAILABLE", true);
    if (!body.ok) { if (typeof body.error !== "string" || !["INVALID_INPUT","INVALID_CREDENTIALS","RATE_LIMITED","UNAUTHENTICATED","FORBIDDEN","REAUTHENTICATION_REQUIRED","PASSWORD_CHANGE_REQUIRED","CONFLICT","LAST_ADMINISTRATOR","ALREADY_BOOTSTRAPPED","SETUP_REQUIRED","STORAGE_UNAVAILABLE","SCHEMA_INCOMPATIBLE","INVALID_REQUEST"].includes(body.error)) throw new AccessRequestError("STORAGE_UNAVAILABLE", true); throw new AccessRequestError(body.error); }
    if (!("data" in body)) throw new AccessRequestError("STORAGE_UNAVAILABLE", true);
    if (resource === "session" && !validSessionState(body.data)) throw new AccessRequestError("STORAGE_UNAVAILABLE", true);
    if (!response.ok) throw new AccessRequestError("STORAGE_UNAVAILABLE");
    return body.data;
  } catch (error) {
    if (error instanceof AccessRequestError) throw error;
    throw new AccessRequestError("STORAGE_UNAVAILABLE", true);
  }
}

/** Presentation state only. The opaque authentication cookie is never read by JavaScript. */
export function AccessProvider({ children, initialSession = null }: { children: ReactNode; initialSession?: AccessSession | null }) {
  const { setLocale } = useLocalization();
  const router = useRouter();
  const [session, setSession] = useState<AccessSession | null>(initialSession);
  const [status, setStatus] = useState<AccessState["status"]>(initialSession ? "ready" : "loading");
  const [setupRequired, setSetupRequired] = useState(false);
  const [error, setError] = useState<AccessState["error"]>(null);
  const [notice, setNotice] = useState<AccessNotice>(null);
  const [localePending, setLocalePending] = useState(false);
  const [transportSuspended, setTransportSuspended] = useState(false);
  const sessionRef = useRef<AccessSession | null>(initialSession);
  const loginCsrf = useRef("");
  const preLoginLocale = useRef<AccessLocale>("de");
  const requestEpoch = useRef(0);
  const refreshSequence = useRef(0);
  const sessionRead = useRef<AbortController | null>(null);
  const pageInactive = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const invalidationPending = useRef(false);
  const reloadAfterInvalidation = useRef(false);
  const historyRevalidationPending = useRef(false);
  const lastActivity = useRef(0);
  // A failed logout keeps only the original opaque context/CSRF revocation ticket.
  // It must never restore business RAM or revoke a different browser session.
  const pendingLogout = useRef<{ contextId: string; csrfToken: string; switch?: boolean } | null>(null);
  // T-001: the next sign-in waits until the server has answered the previous sign-out, so that answer cannot
  // clear the new session cookie.
  const signOutDone = useRef<Promise<void>>(Promise.resolve());
  const [warning, setWarning] = useState<{ idleExpiresAt: number; until: number } | null>(null);

  const applySession = useCallback((incoming: AccessSession | null) => {
    const current = sessionRef.current;
    const next = current && incoming && current.contextId === incoming.contextId
      ? { ...(incoming.employee.version < current.employee.version ? current : incoming), expiresAt: Math.max(current.expiresAt, incoming.expiresAt), idleExpiresAt: Math.max(current.idleExpiresAt, incoming.idleExpiresAt) }
      : incoming;
    if (current?.contextId !== next?.contextId) requestEpoch.current += 1;
    historyRevalidationPending.current = false;
    setTransportSuspended(false);
    sessionRef.current = next;
    setSession(next);
    setLocale(next?.employee.locale ?? preLoginLocale.current, { persist: next ? false : true });
  }, [setLocale]);
  const invalidate = useCallback((reason?: AccessNotice, resetLanguage = true) => {
    // Cancel dirty-navigation warnings before any security-driven hard navigation.
    window.dispatchEvent(new Event(accessInvalidatedEvent));
    requestEpoch.current += 1;
    refreshSequence.current += 1;
    historyRevalidationPending.current = false;
    sessionRef.current = null;
    setTransportSuspended(false);
    setSession(null);
    if (resetLanguage) preLoginLocale.current = getStoredLocalePreference();
    setLocale(preLoginLocale.current);
    if (reason) setNotice(reason);
  }, [setLocale]);
  const broadcast = useCallback((type: "invalidate" | "refresh" | "logout-intent", contextId?: string, lock = false) => {
    // F78: a lock tells the other tabs too, so none of them sends a plain sign-out (which forgets drafts and Touch ID).
    try { channel.current?.postMessage(type === "logout-intent" ? { type, contextId, switch: lock } : { type }); } catch { /* Focus/poll revalidation remains available. */ }
  }, []);

  const refresh = useCallback(async () => {
    if (invalidationPending.current || pageInactive.current) return;
    const logoutTicket = pendingLogout.current;
    if (logoutTicket) invalidationPending.current = true;
    sessionRead.current?.abort();
    const reader = new AbortController();
    sessionRead.current = reader;
    const readOptions = { signal: AbortSignal.any([reader.signal, AbortSignal.timeout(15_000)]) };
    const sequence = ++refreshSequence.current;
    const epoch = requestEpoch.current;
    const superseded = () => sequence !== refreshSequence.current || epoch !== requestEpoch.current || (!logoutTicket && invalidationPending.current);
    try {
      let data = await fetchAccess<SessionState>("session", readOptions);
      if (superseded()) return;
      if (logoutTicket) {
        if (data.session?.contextId === logoutTicket.contextId) {
          try {
            await fetchAccess<null>("logout", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": logoutTicket.csrfToken }, body: logoutTicket.switch ? '{"mode":"switch"}' : "{}" });
          } catch (caught) {
            // Another matching tab may have completed the same revocation first.
            if (!(caught instanceof AccessRequestError) || !["UNAUTHENTICATED", "FORBIDDEN"].includes(caught.code)) throw caught;
          }
          if (superseded()) return;
          data = await fetchAccess<SessionState>("session", readOptions);
          if (superseded()) return;
        }
        if (data.session?.contextId === logoutTicket.contextId) throw new AccessRequestError("STORAGE_UNAVAILABLE", true);
        pendingLogout.current = null;
        invalidationPending.current = false;
        reloadAfterInvalidation.current = false;
        setNotice(logoutTicket.switch ? "locked" : "signedOut");
        broadcast("refresh");
        if (data.session) {
          // A different browser context belongs to a fresh provider; never revoke it.
          invalidate(); setStatus("loading");
          window.location.replace("/operations");
          return;
        }
      }
      if (sessionRef.current && !data.session) {
        invalidate("expired");
        loginCsrf.current = data.loginCsrfToken; setSetupRequired(data.setupRequired); setStatus("ready");
        router.replace("/login"); router.refresh();
        return;
      }
      if (reloadAfterInvalidation.current || (sessionRef.current && (sessionRef.current.contextId !== data.session?.contextId || sessionRef.current.employee.id !== data.session?.employee.id))) {
        reloadAfterInvalidation.current = false;
        invalidate(); setStatus("loading");
        window.location.replace(data.session ? "/operations" : "/login");
        return;
      }
      loginCsrf.current = data.loginCsrfToken;
      setSetupRequired(data.setupRequired);
      applySession(data.session);
      setError(null);
      setStatus("ready");
      if (logoutTicket) { router.replace("/login"); router.refresh(); }
    } catch (caught) {
      if (superseded()) return;
      if (logoutTicket) {
        setError(accessErrorCode(caught)); setStatus("unavailable");
        return;
      }
      if (caught instanceof AccessRequestError && caught.transient && sessionRef.current) {
        historyRevalidationPending.current = true;
        setTransportSuspended(true); setError("STORAGE_UNAVAILABLE"); setStatus("unavailable");
        return;
      }
      invalidate();
      setError(accessErrorCode(caught));
      setStatus("unavailable");
    } finally {
      if (sessionRead.current === reader) sessionRead.current = null;
      if (logoutTicket && pendingLogout.current === logoutTicket) invalidationPending.current = false;
    }
  }, [applySession, broadcast, invalidate, router]);

  useEffect(() => {
    const suspend = () => {
      if (invalidationPending.current || !sessionRef.current) return;
      refreshSequence.current += 1;
      historyRevalidationPending.current = true;
      setTransportSuspended(true); setError("STORAGE_UNAVAILABLE"); setStatus("unavailable");
    };
    window.addEventListener(businessTransportSuspendEvent, suspend);
    return () => window.removeEventListener(businessTransportSuspendEvent, suspend);
  }, []);

  const mutate = useCallback(async <T,>(operation: Operation, body: object): Promise<T> => {
    const current = sessionRef.current;
    if (!current || historyRevalidationPending.current) throw new AccessRequestError("UNAUTHENTICATED");
    const epoch = requestEpoch.current;
    try {
      const data = await fetchAccess<T>(operation, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": current.csrfToken }, body: JSON.stringify(body) });
      if (epoch !== requestEpoch.current) throw new AccessRequestError("UNAUTHENTICATED");
      if ((operation === "profile" || operation === "reauthenticate" || operation === "activity") && data && typeof data === "object" && "session" in data) {
        if (!historyRevalidationPending.current) applySession((data as { session: AccessSession }).session);
      }
      if (operation === "change-password") {
        invalidate("passwordChanged");
        broadcast("invalidate");
        broadcast("refresh");
        await refresh();
        router.replace("/login");
        router.refresh();
      } else if (operation === "profile" || operation === "create-employee" || operation === "update-employee" || operation === "reset-staff-password") {
        broadcast("refresh");
        if (operation !== "profile") void refresh();
      }
      return data;
    } catch (caught) {
      if (caught instanceof AccessRequestError && caught.code === "UNAUTHENTICATED" && epoch === requestEpoch.current) {
        invalidate("expired");
        broadcast("refresh");
        void refresh();
        router.replace("/login"); router.refresh();
      }
      throw caught;
    }
  }, [applySession, broadcast, invalidate, refresh, router]);
  const read = useCallback(async <T,>(resource: Resource): Promise<T> => {
    if (!sessionRef.current || historyRevalidationPending.current) throw new AccessRequestError("UNAUTHENTICATED");
    const epoch = requestEpoch.current;
    try {
      const data = await fetchAccess<T>(resource);
      if (epoch !== requestEpoch.current) throw new AccessRequestError("UNAUTHENTICATED");
      return data;
    } catch (caught) {
      if (caught instanceof AccessRequestError && caught.code === "UNAUTHENTICATED" && epoch === requestEpoch.current) { invalidate("expired"); broadcast("refresh"); void refresh(); router.replace("/login"); router.refresh(); }
      throw caught;
    }
  }, [broadcast, invalidate, refresh, router]);

  /** F78: drafts parked before the lock come back only to the same employee, once; the page they were on opens again. */
  const takeParkedDrafts = useCallback(async (signedIn: AccessSession) => {
    try {
      const parked = await fetchAccess<{ path: string; drafts: Record<string, unknown> } | null>("take-drafts", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": signedIn.csrfToken }, body: "{}" });
      setRestoredDrafts(parked?.drafts ?? null);
      return parked && parked.path.startsWith("/") && !parked.path.startsWith("//") ? parked.path : null;
    } catch { setRestoredDrafts(null); return null; }
  }, []);
  const login = useCallback(async (credential: SignInCredential, password: string, remember?: { reason: string }) => {
    await signOutDone.current.catch(() => undefined);
    pendingLogout.current = null;
    invalidate(undefined, false);
    invalidationPending.current = true;
    broadcast("invalidate");
    const epoch = requestEpoch.current;
    try {
      if (!loginCsrf.current) loginCsrf.current = (await fetchAccess<SessionState>("session")).loginCsrfToken;
      const data = await fetchAccess<{ session: AccessSession }>("login", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": loginCsrf.current }, body: JSON.stringify("tileId" in credential ? { tileId: credential.tileId, password } : { login: credential.login, password }) });
      if (epoch !== requestEpoch.current) throw new AccessRequestError("UNAUTHENTICATED");
      const parkedPath = await takeParkedDrafts(data.session);
      invalidationPending.current = false;
      applySession(data.session);
      setError(null); setNotice(parkedPath ? "draftsRestored" : null); setStatus("ready");
      broadcast("refresh");
      // Remembering is best effort: a cancelled Touch ID or a refused role never undoes the password sign-in.
      if (remember && macKeychainAvailable() && mayRememberSignIn(data.session)) {
        try {
          const issued = await fetchAccess<{ deviceToken: string }>("remember-sign-in", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": data.session.csrfToken }, body: "{}" });
          await storeRemembered({ employeeId: data.session.employee.id, displayName: data.session.employee.displayName }, issued.deviceToken, remember.reason);
        } catch { /* the session stays valid; the next opening asks for the password */ }
      }
      router.replace(parkedPath ?? "/operations");
      router.refresh();
    } catch (caught) {
      invalidationPending.current = false;
      broadcast("refresh");
      throw caught;
    }
  }, [applySession, broadcast, invalidate, router, takeParkedDrafts]);
  const resumeRemembered = useCallback(async (entry: RememberedEntry, reason: string) => {
    const deviceToken = await unlockRemembered(entry.employeeId, reason);
    if (!deviceToken) return false;
    await signOutDone.current.catch(() => undefined);
    pendingLogout.current = null;
    invalidate(undefined, false);
    invalidationPending.current = true;
    broadcast("invalidate");
    const epoch = requestEpoch.current;
    try {
      if (!loginCsrf.current) loginCsrf.current = (await fetchAccess<SessionState>("session")).loginCsrfToken;
      const data = await fetchAccess<{ session: AccessSession; deviceToken: string }>("resume-remembered", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": loginCsrf.current }, body: JSON.stringify({ deviceToken }) });
      if (epoch !== requestEpoch.current || data.session.employee.id !== entry.employeeId) throw new AccessRequestError("UNAUTHENTICATED");
      await replaceRemembered(entry.employeeId, data.deviceToken);
      const parkedPath = await takeParkedDrafts(data.session);
      invalidationPending.current = false;
      applySession(data.session);
      setError(null); setNotice(parkedPath ? "draftsRestored" : null); setStatus("ready");
      broadcast("refresh");
      router.replace(parkedPath ?? "/operations");
      router.refresh();
      return true;
    } catch (caught) {
      invalidationPending.current = false;
      broadcast("refresh");
      // Ended on the server (sign-out, 30 days, password or role change): drop it from this Mac as well.
      if (caught instanceof AccessRequestError && caught.code === "INVALID_CREDENTIALS") await forgetRemembered(entry.employeeId);
      throw caught;
    }
  }, [applySession, broadcast, invalidate, router, takeParkedDrafts]);
  const logout = useCallback(async () => {
    const current = sessionRef.current;
    // Only an explicit sign-out forgets the remembered sign-in; closing the app or idle expiry keeps it.
    if (current && macKeychainAvailable()) void forgetRemembered(current.employee.id);
    if (current) pendingLogout.current = { contextId: current.contextId, csrfToken: current.csrfToken };
    invalidate();
    invalidationPending.current = false;
    const logoutContext = current?.contextId ?? pendingLogout.current?.contextId;
    if (logoutContext) broadcast("logout-intent", logoutContext);
    setStatus("loading");
    setWarning(null);
    signOutDone.current = refresh();
    await signOutDone.current;
  }, [broadcast, invalidate, refresh]);
  /** F78: drafts go to the server for this employee first; then the session ends like a sign-out, Touch ID stays. */
  const lock = useCallback(async (reason: "idle" | "switch") => {
    const current = sessionRef.current;
    if (!current || pendingLogout.current) return;
    if (reason === "idle") {
      // Another window may have kept the session alive; only a session about to end is locked.
      try {
        const state = await fetchAccess<SessionState>("session");
        if (state.session?.contextId === current.contextId && state.session.idleExpiresAt - Date.now() > 5_000 && state.session.expiresAt - Date.now() > 5_000) { applySession(state.session); return; }
      } catch { /* locking is the safe answer */ }
      if (sessionRef.current?.contextId !== current.contextId) return;
    }
    // Other tabs of this person park their own unsaved input first; this tab parks last, so its page opens again.
    await otherTabsParked(channel.current, current.contextId);
    await parkOwnDrafts(current.csrfToken);
    if (sessionRef.current?.contextId !== current.contextId || pendingLogout.current) return;
    pendingLogout.current = { contextId: current.contextId, csrfToken: current.csrfToken, switch: true };
    invalidate();
    invalidationPending.current = false;
    broadcast("logout-intent", current.contextId, true);
    setStatus("loading");
    setWarning(null);
    signOutDone.current = refresh();
    await signOutDone.current;
  }, [applySession, broadcast, invalidate, refresh]);

  const sessionContext = session?.contextId;
  useEffect(() => {
    if (!sessionContext) return;
    const events = new EventSource(`/api/staff-access/watch?context=${encodeURIComponent(sessionContext)}`);
    const recheck = () => {
      if (sessionRef.current?.contextId === sessionContext) void refresh();
    };
    events.onmessage = recheck;
    events.onerror = recheck;
    return () => events.close();
  }, [sessionContext, refresh]);

  const changeLocale = useCallback(async (locale: AccessLocale) => {
    if (historyRevalidationPending.current) return;
    const current = sessionRef.current;
    if (!current) { preLoginLocale.current = locale; setLocale(locale); return; }
    if (current.employee.locale === locale) return;
    setLocalePending(true); setError(null);
    try {
      await mutate<{ session: AccessSession }>("profile", { locale, expectedVersion: current.employee.version, commandId: crypto.randomUUID() });
      setNotice("localeSaved");
    } catch (caught) { setError(accessErrorCode(caught)); }
    finally { setLocalePending(false); }
  }, [mutate, setLocale]);

  useEffect(() => {
    let disposed = false;
    let invalidationTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const connection = new BroadcastChannel("reschuhe-studio-os.access"), tab = crypto.randomUUID();
      channel.current = connection;
      connection.onmessage = event => {
        if (event.data?.type === "logout-intent") {
          const current = sessionRef.current;
          if (!current || current.contextId !== event.data.contextId) return;
          // Each matching tab keeps its own CSRF; no token crosses the channel.
          pendingLogout.current = { contextId: current.contextId, csrfToken: current.csrfToken, switch: event.data.switch === true };
          invalidate();
          reloadAfterInvalidation.current = false; invalidationPending.current = false;
          setStatus("loading");
          void refresh();
        } else if (event.data?.type === "lock-intent" && typeof event.data.lockId === "string") {
          // F78: another tab of the same person is about to lock; this tab's unsaved input is parked before that.
          const current = sessionRef.current, lockId = event.data.lockId as string;
          if (!current || current.contextId !== event.data.contextId) return;
          const reply = (type: "lock-ack" | "lock-parked") => { try { connection.postMessage({ type, lockId, tab }); } catch { /* the lock goes on */ } };
          reply("lock-ack");
          void parkOwnDrafts(current.csrfToken).finally(() => reply("lock-parked"));
        } else if (event.data?.type === "invalidate") {
          invalidationPending.current = true;
          reloadAfterInvalidation.current = true;
          invalidate(); setStatus("loading");
          clearTimeout(invalidationTimer);
          invalidationTimer = setTimeout(() => {
            if (!disposed && invalidationPending.current) { setError("STORAGE_UNAVAILABLE"); setStatus("unavailable"); }
          }, 20_000);
        } else if (event.data?.type === "refresh") {
          if (!pendingLogout.current) invalidationPending.current = false;
          clearTimeout(invalidationTimer);
          void refresh();
        }
      };
    } catch { channel.current = null; }
    const focus = () => { if (!disposed && document.visibilityState === "visible") void refresh(); };
    const suspendForHistory = () => {
      // Keep only the provider's volatile RAM until GET session confirms the same
      // context. Its business children are synchronously removed before freeze.
      requestEpoch.current += 1;
      refreshSequence.current += 1;
      historyRevalidationPending.current = true;
      setStatus("loading");
    };
    const pageShow = (event: PageTransitionEvent) => {
      if (disposed) return;
      pageInactive.current = false;
      if (event.persisted) suspendForHistory();
      void refresh();
    };
    const pageHide = () => {
      pageInactive.current = true;
      sessionRead.current?.abort();
      flushSync(suspendForHistory);
    };
    window.addEventListener("pagehide", pageHide);
    window.addEventListener("focus", focus);
    window.addEventListener("pageshow", pageShow);
    document.addEventListener("visibilitychange", focus);
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30_000);
    queueMicrotask(() => {
      if (disposed) return;
      preLoginLocale.current = getStoredLocalePreference();
      setLocale(preLoginLocale.current);
      if (sessionRef.current) setLocale(sessionRef.current.employee.locale, { persist: false });
      void refresh();
    });
    return () => {
      disposed = true; refreshSequence.current += 1; sessionRead.current?.abort(); clearTimeout(invalidationTimer);
      window.removeEventListener("pagehide", pageHide);
      window.removeEventListener("focus", focus); window.removeEventListener("pageshow", pageShow);
      document.removeEventListener("visibilitychange", focus); window.clearInterval(poll);
      channel.current?.close(); channel.current = null;
    };
  }, [invalidate, refresh, setLocale]);
  useEffect(() => {
    const activity = (event: Event) => {
      if (!event.isTrusted || document.visibilityState !== "visible" || !sessionRef.current || historyRevalidationPending.current || Date.now() - lastActivity.current < 60_000) return;
      lastActivity.current = Date.now();
      void mutate<{ session: AccessSession }>("activity", {}).catch(() => { /* mutate handles expired sessions; polling rechecks availability. */ });
    };
    window.addEventListener("pointerdown", activity, { passive: true }); window.addEventListener("keydown", activity);
    return () => { window.removeEventListener("pointerdown", activity); window.removeEventListener("keydown", activity); };
  }, [mutate]);
  useEffect(() => {
    if (!session) return;
    const end = Math.min(session.expiresAt, session.idleExpiresAt);
    const later = (at: number, action: () => void) => window.setTimeout(action, Math.min(Math.max(0, at - Date.now()), 2_147_483_647));
    // F78: 30 seconds of warning, then the lock two seconds before the server ends the session (drafts still kept).
    const warn = later(end - 30_000, () => setWarning({ idleExpiresAt: session.idleExpiresAt, until: end - 2_000 }));
    const lockTimer = later(end - 2_000, () => { void lock("idle"); });
    const timer = later(end, () => { if (sessionRef.current?.contextId === session.contextId && !pendingLogout.current && Date.now() >= Math.min(sessionRef.current.expiresAt, sessionRef.current.idleExpiresAt)) { invalidate("expired"); void refresh(); router.replace("/login"); router.refresh(); } });
    return () => { window.clearTimeout(warn); window.clearTimeout(lockTimer); window.clearTimeout(timer); };
  }, [session, invalidate, lock, refresh, router]);
  const stayActive = useCallback(async () => {
    lastActivity.current = Date.now();
    setWarning(null);
    try { await mutate<{ session: AccessSession }>("activity", {}); } catch { /* mutate handles an ended session */ }
  }, [mutate]);

  const retry = useCallback(async () => { if (!pendingLogout.current) invalidationPending.current = false; setStatus(current => current === "ready" ? current : "loading"); await refresh(); }, [refresh]);
  async function revealRecovery() {
    const {loginCsrfToken}=await fetchAccess<SessionState>("session");
    await fetchAccess<null>("reveal-recovery",{method:"POST",headers:{"Content-Type":"application/json","X-CSRF-Token":loginCsrfToken},body:"{}"});
  }
  return <Context.Provider value={{ revealRecovery, session, status, setupRequired, notice, error, localePending, transportSuspended, refresh: retry, login, lock, idleWarningUntil: warning && session && warning.idleExpiresAt === session.idleExpiresAt ? warning.until : null, stayActive, resumeRemembered, logout, changeLocale, mutate, read, hasPermission: permission => hasAccessPermission(session, permission), clearNotice: () => setNotice(null) }}>{children}</Context.Provider>;
}
export function useStaffAccess(): AccessState {
  const value = useContext(Context);
  if (!value) throw new Error("AccessProvider is required");
  return value;
}
export function AccessWorkspaceBoundary({ status, children }: { status: PublicSystemStatus; children: ReactNode }) {
  const access = useStaffAccess();
  const pathname = usePathname();
  const businessVisible = pathname !== "/login" && access.status === "ready" && access.session && !access.session.employee.mustChangePassword;
  const content = businessVisible ? children : <AccessScreen key={`${access.status}:${access.session?.contextId ?? "public"}`} />;
  // During history revalidation retain this provider, but render no business DOM.
  // invalidate() clears session on logout, account switch, expiry or failed checks,
  // unmounting the provider; a different contextId always creates a fresh one.
  if (!access.session || access.session.employee.mustChangePassword) return content;
  return <WorkspaceProvider key={access.session.contextId} status={status}><CustomerWorkspaceProvider session={access.session} ready={access.status === "ready"} revalidateAccess={access.refresh}><OrderWorkspaceProvider session={access.session} ready={access.status === "ready"} revalidateAccess={access.refresh}><PricingWorkspaceProvider session={access.session} ready={access.status === "ready"} revalidateAccess={access.refresh}><ResponsibilityProvider>{content}</ResponsibilityProvider></PricingWorkspaceProvider></OrderWorkspaceProvider></CustomerWorkspaceProvider></WorkspaceProvider>;
}
