"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { useLocalization } from "@/localization/localization-provider";
import { getStoredLocalePreference } from "@/localization/locale-preference";
import { WorkspaceProvider, type PublicSystemStatus } from "@/workspaces/workspace-provider";
import { OrderWorkspaceProvider } from "@/order-workspace/order-workspace-provider";
import { CustomerWorkspaceProvider } from "@/customer-workspace/customer-workspace-provider";
import { AccessScreen } from "./access-screen";
import { accessInvalidatedEvent } from "./access-events";
import { hasAccessPermission, type AccessApiResponse, type AccessErrorCode, type AccessLocale, type AccessPermission, type AccessSession, type SessionState } from "./access-contract";

export class AccessRequestError extends Error {
  constructor(readonly code: AccessErrorCode | "INVALID_REQUEST") { super(code); this.name = "AccessRequestError"; }
}
export function accessErrorCode(error: unknown): AccessErrorCode | "INVALID_REQUEST" {
  return error instanceof AccessRequestError ? error.code : "STORAGE_UNAVAILABLE";
}
type Operation = "reauthenticate" | "change-password" | "profile" | "create-employee" | "update-employee" | "activity";
type Resource = "employees" | "security-events";
export type AccessNotice = "expired" | "signedOut" | "passwordChanged" | "localeSaved" | null;
type AccessState = {
  session: AccessSession | null;
  status: "loading" | "ready" | "unavailable";
  setupRequired: boolean;
  notice: AccessNotice;
  error: AccessErrorCode | "INVALID_REQUEST" | null;
  localePending: boolean;
  refresh: () => Promise<void>;
  login: (login: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changeLocale: (locale: AccessLocale) => Promise<void>;
  mutate: <T>(operation: Operation, body: object) => Promise<T>;
  read: <T>(resource: Resource) => Promise<T>;
  hasPermission: (permission: AccessPermission) => boolean;
  clearNotice: () => void;
};
const Context = createContext<AccessState | null>(null);

async function fetchAccess<T>(resource: string, init?: RequestInit): Promise<T> {
  try {
    const response = await fetch(`/api/staff-access/${resource}`, { ...init, credentials: "same-origin", cache: "no-store", redirect: "error", signal: init?.signal ?? AbortSignal.timeout(15_000) });
    const body = await response.json() as AccessApiResponse<T>;
    if (!body.ok) throw new AccessRequestError(body.error);
    if (!response.ok) throw new AccessRequestError("STORAGE_UNAVAILABLE");
    return body.data;
  } catch (error) {
    if (error instanceof AccessRequestError) throw error;
    throw new AccessRequestError("STORAGE_UNAVAILABLE");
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
  const sessionRef = useRef<AccessSession | null>(initialSession);
  const loginCsrf = useRef("");
  const preLoginLocale = useRef<AccessLocale>("de");
  const requestEpoch = useRef(0);
  const refreshSequence = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const invalidationPending = useRef(false);
  const reloadAfterInvalidation = useRef(false);
  const historyRevalidationPending = useRef(false);
  const lastActivity = useRef(0);

  const applySession = useCallback((incoming: AccessSession | null) => {
    const current = sessionRef.current;
    const next = current && incoming && current.contextId === incoming.contextId
      ? { ...(incoming.employee.version < current.employee.version ? current : incoming), expiresAt: Math.max(current.expiresAt, incoming.expiresAt), idleExpiresAt: Math.max(current.idleExpiresAt, incoming.idleExpiresAt) }
      : incoming;
    if (current?.contextId !== next?.contextId) requestEpoch.current += 1;
    historyRevalidationPending.current = false;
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
    setSession(null);
    if (resetLanguage) preLoginLocale.current = getStoredLocalePreference();
    setLocale(preLoginLocale.current);
    if (reason) setNotice(reason);
  }, [setLocale]);
  const broadcast = useCallback((type: "invalidate" | "refresh") => {
    try { channel.current?.postMessage({ type }); } catch { /* Focus/poll revalidation remains available. */ }
  }, []);

  const refresh = useCallback(async () => {
    if (invalidationPending.current) return;
    const sequence = ++refreshSequence.current;
    const epoch = requestEpoch.current;
    try {
      const data = await fetchAccess<SessionState>("session");
      if (sequence !== refreshSequence.current || epoch !== requestEpoch.current || invalidationPending.current) return;
      if (sessionRef.current && !data.session) {
        invalidate("expired");
        loginCsrf.current = data.loginCsrfToken; setSetupRequired(data.setupRequired); setStatus("ready");
        router.replace("/login"); router.refresh();
        return;
      }
      if (reloadAfterInvalidation.current || (sessionRef.current && sessionRef.current.contextId !== data.session?.contextId)) {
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
    } catch (caught) {
      if (sequence !== refreshSequence.current || epoch !== requestEpoch.current) return;
      invalidate();
      setError(accessErrorCode(caught));
      setStatus("unavailable");
    }
  }, [applySession, invalidate, router]);

  const mutate = useCallback(async <T,>(operation: Operation, body: object): Promise<T> => {
    const current = sessionRef.current;
    if (!current || historyRevalidationPending.current) throw new AccessRequestError("UNAUTHENTICATED");
    const epoch = requestEpoch.current;
    try {
      const data = await fetchAccess<T>(operation, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": current.csrfToken }, body: JSON.stringify(body) });
      if (epoch !== requestEpoch.current) throw new AccessRequestError("UNAUTHENTICATED");
      if ((operation === "profile" || operation === "reauthenticate" || operation === "activity") && data && typeof data === "object" && "session" in data) {
        applySession((data as { session: AccessSession }).session);
      }
      if (operation === "change-password") {
        invalidate("passwordChanged");
        broadcast("invalidate");
        broadcast("refresh");
        await refresh();
        router.replace("/login");
        router.refresh();
      } else if (operation === "profile" || operation === "create-employee" || operation === "update-employee") {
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

  const login = useCallback(async (loginName: string, password: string) => {
    invalidate(undefined, false);
    invalidationPending.current = true;
    broadcast("invalidate");
    const epoch = requestEpoch.current;
    try {
      if (!loginCsrf.current) loginCsrf.current = (await fetchAccess<SessionState>("session")).loginCsrfToken;
      const data = await fetchAccess<{ session: AccessSession }>("login", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": loginCsrf.current }, body: JSON.stringify({ login: loginName, password }) });
      if (epoch !== requestEpoch.current) throw new AccessRequestError("UNAUTHENTICATED");
      invalidationPending.current = false;
      applySession(data.session);
      setError(null); setNotice(null); setStatus("ready");
      broadcast("refresh");
      router.replace("/operations");
      router.refresh();
    } catch (caught) {
      invalidationPending.current = false;
      broadcast("refresh");
      throw caught;
    }
  }, [applySession, broadcast, invalidate, router]);
  const logout = useCallback(async () => {
    const current = sessionRef.current;
    invalidate();
    invalidationPending.current = true;
    broadcast("invalidate");
    setStatus("loading");
    try {
      if (current) await fetchAccess<null>("logout", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": current.csrfToken }, body: "{}" });
      invalidationPending.current = false;
      setNotice("signedOut");
      broadcast("refresh");
      await refresh();
      router.replace("/login"); router.refresh();
    } catch (caught) {
      invalidationPending.current = false;
      setError(accessErrorCode(caught)); setStatus("unavailable");
    }
  }, [broadcast, invalidate, refresh, router]);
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
      const connection = new BroadcastChannel("reschuhe-studio-os.access");
      channel.current = connection;
      connection.onmessage = event => {
        if (event.data?.type === "invalidate") {
          invalidationPending.current = true;
          reloadAfterInvalidation.current = true;
          invalidate(); setStatus("loading");
          clearTimeout(invalidationTimer);
          invalidationTimer = setTimeout(() => {
            if (!disposed && invalidationPending.current) { setError("STORAGE_UNAVAILABLE"); setStatus("unavailable"); }
          }, 20_000);
        } else if (event.data?.type === "refresh") {
          invalidationPending.current = false;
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
      if (event.persisted) suspendForHistory();
      void refresh();
    };
    const pageHide = () => { flushSync(suspendForHistory); };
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
      disposed = true; refreshSequence.current += 1; clearTimeout(invalidationTimer);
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
    const delay = Math.max(0, Math.min(session.expiresAt, session.idleExpiresAt) - Date.now());
    const timer = window.setTimeout(() => { invalidate("expired"); void refresh(); router.replace("/login"); router.refresh(); }, Math.min(delay, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [session, invalidate, refresh, router]);

  const retry = useCallback(async () => { invalidationPending.current = false; setStatus(current => current === "ready" ? current : "loading"); await refresh(); }, [refresh]);
  return <Context.Provider value={{ session, status, setupRequired, notice, error, localePending, refresh: retry, login, logout, changeLocale, mutate, read, hasPermission: permission => hasAccessPermission(session, permission), clearNotice: () => setNotice(null) }}>{children}</Context.Provider>;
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
  return <WorkspaceProvider key={access.session.contextId} status={status}><CustomerWorkspaceProvider session={access.session} ready={access.status === "ready"} revalidateAccess={access.refresh}><OrderWorkspaceProvider session={access.session} ready={access.status === "ready"} revalidateAccess={access.refresh}>{content}</OrderWorkspaceProvider></CustomerWorkspaceProvider></WorkspaceProvider>;
}
