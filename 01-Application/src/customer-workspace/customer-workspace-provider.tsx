"use client";

import { peekRestoredDraft, useConsumedDraft, useDraftSource } from "@/staff-access/draft-parking";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useWorkspace } from "@/workspaces/workspace-provider";
import { accessInvalidatedEvent, businessPrivacyFault, businessPrivacyRecoveryEvent, businessPrivacyResetEvent, invalidateBusinessPrivacy, suspendBusinessTransport } from "@/staff-access/access-events";
import type { AccessPermission, AccessSession } from "@/staff-access/access-contract";
import type { CustomerApiResponse, CustomerErrorCode, CustomerKind, CustomerMutationResult, CustomerOperation, CustomerSort, CustomerStatusFilter } from "./customer-contract";
import { beginCustomerCommand, completeCustomerCommand, ownsCustomerCommand, putCustomerDraft, removeCustomerDraft, replaceUnchangedCustomerDraft, updateCustomerCommand, type CustomerDraftStore } from "./customer-draft-store";
import { isDraftDirty, type PendingCustomerCommand, type CustomerEditorDraft } from "./customer-draft";

export type CustomerReadOperation = "search" | "get" | "duplicates" | "history" | "contacts" | "contact" | "units" | "unit";
type CustomerApiOperation = CustomerReadOperation | CustomerOperation;
export class CustomerRequestError extends Error {
  constructor(readonly code: CustomerErrorCode | "INVALID_REQUEST" | "ABORTED", readonly uncertain = false) { super(code); this.name = "CustomerRequestError"; }
}
export type CustomerListScope = CustomerKind | `contacts:${string}` | `units:${string}` | `history:${string}`;
export type CustomerListState = { query: string; status: CustomerStatusFilter; sort: CustomerSort; offset: number; selectedId: string | null; scrollY: number };
const emptyList: CustomerListState = { query: "", status: "active", sort: "number-asc", offset: 0, selectedId: null, scrollY: 0 };
const reads = new Set<string>(["search", "get", "duplicates", "history", "contacts", "contact", "units", "unit"]);
function requiredPermission(operation: CustomerApiOperation, body: object): AccessPermission {
  const kind = Reflect.get(body, "kind");
  const organization = operation.includes("organization") || operation.includes("contact") || operation.includes("unit") || kind === "B2B";
  const scope = organization ? "organizations" : "customers";
  const action = reads.has(operation) ? "read" : operation.startsWith("archive-") ? "archive" : operation.startsWith("create-") ? "create" : "update";
  return `${scope}:${action}`;
}
type CustomerWorkspaceState = {
  customersKind: CustomerKind; setCustomersKind: (kind: CustomerKind) => void; ready: boolean; fault: CustomerErrorCode | "INVALID_REQUEST" | null; activeEditor: string | null; drafts: Readonly<Record<string, CustomerEditorDraft>>; hasDirtyDrafts: boolean; navigationNotice: boolean; pendingNavigation: boolean; revision: number; lastCommit: CustomerMutationResult | null;
  request: <T>(operation: CustomerApiOperation, body: object, options?: { signal?: AbortSignal }) => Promise<T>;
  hasPermission: (permission: AccessPermission) => boolean;
  listState: (scope: CustomerListScope) => CustomerListState;
  updateList: (scope: CustomerListScope, patch: Partial<CustomerListState>) => void;
  putDraft: (draft: CustomerEditorDraft) => void; beginCommand: (draft: CustomerEditorDraft, command: PendingCustomerCommand) => boolean; updateCommand: (key: string, command: PendingCustomerCommand, state: "unknown" | null) => void; ownsCommand: (key: string, command: PendingCustomerCommand) => boolean; replaceDraft: (expected: CustomerEditorDraft, next: CustomerEditorDraft) => void; removeDraft: (key: string) => void; setActiveEditor: (key: string | null) => void;
  discardAllDrafts: () => void; requestNavigation: (action: () => void, draftKey?: string) => void; stay: () => void; discardAndNavigate: () => void;
  resumeDraft: (key: string) => void; keepDraftAndClose: () => void; canPresentResult: () => boolean; dismissNavigationNotice: () => void; retryData: () => void; committed: (key?: string, receipt?: CustomerMutationResult) => void;
};
const validResponseErrors = new Set<string>(["INVALID_INPUT","INVALID_CREDENTIALS","RATE_LIMITED","UNAUTHENTICATED","FORBIDDEN","REAUTHENTICATION_REQUIRED","PASSWORD_CHANGE_REQUIRED","CONFLICT","LAST_ADMINISTRATOR","ALREADY_BOOTSTRAPPED","SETUP_REQUIRED","STORAGE_UNAVAILABLE","SCHEMA_INCOMPATIBLE","INVALID_REQUEST","NOT_FOUND","INVALID_RELATION","ARCHIVED","LIMIT_REACHED","COMMAND_EXPIRED","DUPLICATE_REVIEW_REQUIRED"]);
const Context = createContext<CustomerWorkspaceState | null>(null);
const subscribeToHydration = () => () => {};
const clientHydrationSnapshot = () => true;
const serverHydrationSnapshot = () => false;

/** F78: only well-formed, command-free drafts are taken back; anything else starts empty. */
function restoredCustomerDrafts(value: unknown): { drafts: CustomerDraftStore; active: string | null } {
  if (!value || typeof value !== "object") return { drafts: {}, active: null };
  const { drafts, active } = value as { drafts?: unknown; active?: unknown };
  if (!drafts || typeof drafts !== "object") return { drafts: {}, active: null };
  const kept = Object.fromEntries(Object.entries(drafts as Record<string, CustomerEditorDraft>).filter(([key, draft]) => draft && typeof draft === "object" && draft.key === key && typeof draft.origin === "string" && draft.values && typeof draft.values === "object").map(([key, draft]) => [key, { ...draft, command: null }]));
  return { drafts: kept, active: typeof active === "string" && active in kept ? active : null };
}
/** Actor-scoped RAM only. Parent's keyed session boundary owns its complete lifetime. */
export function CustomerWorkspaceProvider({ session, ready, revalidateAccess, children }: { session: AccessSession; ready: boolean; revalidateAccess: () => Promise<void>; children: ReactNode }) {
  const { enabled: demo, isDemoEnabled } = useWorkspace();
  // The server and first hydration pass expose a static placeholder, never inert-looking inputs.
  const hydrated = useSyncExternalStore(subscribeToHydration, clientHydrationSnapshot, serverHydrationSnapshot);
  const clientReady = ready && hydrated;
  const [customersKind, setCustomersKind] = useState<CustomerKind>("B2C");
  const [lists, setLists] = useState<Partial<Record<CustomerListScope, CustomerListState>>>({});
  // F78: unsaved customer forms parked before the lock come back for the same employee.
  const [parked] = useState(() => restoredCustomerDrafts(peekRestoredDraft("customers")));
  useConsumedDraft("customers");
  const [drafts, setDrafts] = useState<CustomerDraftStore>(parked.drafts);
  const draftStore = useRef<CustomerDraftStore>(parked.drafts);
  const changeDrafts = useCallback((change: (store: CustomerDraftStore) => CustomerDraftStore) => { const next = change(draftStore.current); draftStore.current = next; setDrafts(next); }, []);
  const [activeEditor, setActiveEditor] = useState<string | null>(parked.active);
  const [fault, setFault] = useState<CustomerWorkspaceState["fault"]>(null);
  const [navigationNotice, setNavigationNotice] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<{ action: () => void; keys: readonly string[] } | null>(null);
  const [revision, setRevision] = useState(0);
  const [lastCommit, setLastCommit] = useState<CustomerMutationResult | null>(null);
  const context = useRef(session.contextId);
  const current = useRef({ session, ready: clientReady });
  const mounted = useRef(true);
  const securityReset = useRef(false);
  const epoch = useRef(0);
  const pending = useRef(new Map<AbortController, boolean>());
  const pathname = usePathname();
  const router = useRouter();
  // F78: after the sign-in the app first opens the page the parked form was on; the form opens there again.
  const resumeEditor = useRef<string | null>(parked.active);
  const previousPath = useRef(pathname);
  const hasDirtyDrafts = Object.values(drafts).some(isDraftDirty);
  useDraftSource("customers", () => {
    const unsaved = Object.values(draftStore.current).filter(draft => !draft.command && isDraftDirty(draft));
    return unsaved.length ? { drafts: Object.fromEntries(unsaved.map(draft => [draft.key, draft])), active: activeEditor } : null;
  });
  useLayoutEffect(() => { current.current = { session, ready: clientReady }; if (!clientReady || demo) for (const [controller, write] of pending.current) if (!write) controller.abort(); }, [session, clientReady, demo]);
  useEffect(() => { mounted.current = true; const requests = pending.current; return () => { mounted.current = false; epoch.current += 1; for (const controller of requests.keys()) controller.abort(); requests.clear(); draftStore.current = {}; }; }, []);
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    let disposed = false;
    queueMicrotask(() => { if (!disposed) { const key = resumeEditor.current; if (key && drafts[key]?.origin.split("?")[0] === pathname) { setActiveEditor(key); setNavigationNotice(false); resumeEditor.current = null; } else { setActiveEditor(null); setNavigationNotice(hasDirtyDrafts); } } });
    return () => { disposed = true; };
  }, [pathname, hasDirtyDrafts, drafts]);
  useEffect(() => {
    const reset = () => {
      securityReset.current = true; epoch.current += 1;
      for (const controller of pending.current.keys()) controller.abort();
      changeDrafts(() => ({})); setLists({}); setActiveEditor(null); setPendingNavigation(null); setNavigationNotice(false); setFault("UNAUTHENTICATED");
    };
    window.addEventListener(accessInvalidatedEvent, reset);
    return () => window.removeEventListener(accessInvalidatedEvent, reset);
  }, [changeDrafts]);
  useEffect(() => {
    if (!hasDirtyDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { if (securityReset.current || !mounted.current || !current.current.ready) return; event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDirtyDrafts]);
  useEffect(() => {
    const reset = (event: Event) => { epoch.current += 1; for (const controller of pending.current.keys()) controller.abort(); changeDrafts(() => ({})); setLists({}); setActiveEditor(null); setPendingNavigation(null); setNavigationNotice(false); resumeEditor.current = null; setLastCommit(null); setFault(businessPrivacyFault(event)); };
    const recover = () => { setFault(null); setRevision(value => value + 1); };
    window.addEventListener(businessPrivacyResetEvent, reset); window.addEventListener(businessPrivacyRecoveryEvent, recover);
    return () => { window.removeEventListener(businessPrivacyResetEvent, reset); window.removeEventListener(businessPrivacyRecoveryEvent, recover); };
  }, [changeDrafts]);
  const closePrivateData = useCallback((code: CustomerWorkspaceState["fault"]) => {
    invalidateBusinessPrivacy(code === "UNAUTHENTICATED" || code === "FORBIDDEN" || code === "SCHEMA_INCOMPATIBLE" ? code : "STORAGE_UNAVAILABLE");
    void revalidateAccess();
  }, [revalidateAccess]);
  const request = useCallback(async <T,>(operation: CustomerApiOperation, body: object, options?: { signal?: AbortSignal }): Promise<T> => {
    if (options?.signal?.aborted) throw new CustomerRequestError("ABORTED");
    const snapshot = current.current;
    if (isDemoEnabled() || !mounted.current || !snapshot.ready || snapshot.session.contextId !== context.current) throw new CustomerRequestError("ABORTED");
    if (!snapshot.session.permissions.includes(requiredPermission(operation, body))) throw new CustomerRequestError("FORBIDDEN");
    const requestEpoch = epoch.current;
    const controller = new AbortController(); const write = !reads.has(operation);
    pending.current.set(controller, write);
    const abort = () => controller.abort(); options?.signal?.addEventListener("abort", abort, { once: true });
    const timeout = AbortSignal.timeout(15_000);
    try {
      const response = await fetch(`/api/customer-workspace/${operation}`, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", headers: { "Content-Type": "application/json", "X-CSRF-Token": snapshot.session.csrfToken }, body: JSON.stringify(body), signal: AbortSignal.any([controller.signal, timeout]) });
      const result = await response.json() as CustomerApiResponse<T>;
   if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean' || (result.ok ? !Object.hasOwn(result, 'data') : typeof result.error !== 'string' || !validResponseErrors.has(result.error))) throw new Error('Malformed response');

      if (!mounted.current || context.current !== snapshot.session.contextId || epoch.current !== requestEpoch) throw new CustomerRequestError("ABORTED");
      if (!result.ok) {
        if (["UNAUTHENTICATED", "FORBIDDEN", "STORAGE_UNAVAILABLE", "SCHEMA_INCOMPATIBLE"].includes(result.error)) closePrivateData(result.error);
        throw new CustomerRequestError(result.error);
      }
      if (!response.ok) throw new Error("Unexpected response");
      return result.data;
    } catch (caught) {
      if (caught instanceof CustomerRequestError) throw caught;
      if (controller.signal.aborted || !mounted.current || epoch.current !== requestEpoch) throw new CustomerRequestError("ABORTED");
      if (!write) suspendBusinessTransport();
      throw new CustomerRequestError("STORAGE_UNAVAILABLE", write);
    } finally { pending.current.delete(controller); options?.signal?.removeEventListener("abort", abort); }
  }, [closePrivateData, isDemoEnabled]);
  function removeDraft(key: string) { if (draftStore.current[key]?.command) return; changeDrafts(previous => removeCustomerDraft(previous, key)); setActiveEditor(previous => previous === key ? null : previous); }
  function requestNavigation(action: () => void, draftKey?: string) {
    const keys = Object.values(draftStore.current).filter(draft => isDraftDirty(draft) && (!draftKey || draft.key === draftKey)).map(draft => draft.key);
    if (keys.length) setPendingNavigation({ action, keys }); else action();
  }
  function discardAndNavigate() {
    const request = pendingNavigation; if (!request) return;
    changeDrafts(previous => Object.fromEntries(Object.entries(previous).filter(([key, draft]) => !request.keys.includes(key) || draft.command !== null)));
    setActiveEditor(null); setNavigationNotice(Object.values(draftStore.current).some(draft => draft.command !== null)); setPendingNavigation(null); request.action();
  }
  return <Context.Provider value={{ customersKind, setCustomersKind, ready: clientReady && !fault && !demo, fault, activeEditor, drafts, hasDirtyDrafts, navigationNotice, pendingNavigation: pendingNavigation !== null, revision, lastCommit, request, hasPermission: permission => ready && session.permissions.includes(permission), listState: scope => lists[scope] ?? emptyList, updateList: (scope, patch) => setLists(previous => ({ ...previous, [scope]: { ...(previous[scope] ?? emptyList), ...patch } })), putDraft: draft => changeDrafts(previous => putCustomerDraft(previous, draft)), beginCommand: (draft, command) => { const previous = draftStore.current; const next = beginCustomerCommand(previous, draft, command); if (next === previous) return false; changeDrafts(() => next); return true; }, updateCommand: (key, command, state) => changeDrafts(previous => updateCustomerCommand(previous, key, command, state)), ownsCommand: (key, command) => ownsCustomerCommand(draftStore.current, key, command), replaceDraft: (expected, next) => { const previous = draftStore.current; const replacement = replaceUnchangedCustomerDraft(previous, expected, next); if (replacement === previous) return; changeDrafts(() => replacement); setRevision(value => value + 1); }, removeDraft, setActiveEditor, discardAllDrafts: () => { changeDrafts(previous => Object.fromEntries(Object.entries(previous).filter(([, draft]) => draft.command !== null)));  setActiveEditor(null); setNavigationNotice(false); setPendingNavigation(null); }, requestNavigation, stay: () => setPendingNavigation(null), discardAndNavigate, resumeDraft: key => { const draft = draftStore.current[key]; if (!draft) return; if (draft.origin.split("?")[0] === pathname) { setActiveEditor(key); setNavigationNotice(false); } else { resumeEditor.current = key; router.push(draft.origin); } }, keepDraftAndClose: () => { setActiveEditor(null); setNavigationNotice(true); }, canPresentResult: () => mounted.current && current.current.ready && !securityReset.current && !isDemoEnabled(), dismissNavigationNotice: () => setNavigationNotice(false), retryData: () => { setFault(null); setRevision(value => value + 1); }, committed: (key, receipt) => { if (key && receipt) { const own = ownsCustomerCommand(draftStore.current, key, { operation: receipt.operation, body: { commandId: receipt.commandId } }); changeDrafts(previous => completeCustomerCommand(previous, key, receipt)); if (own) setActiveEditor(previous => previous === key ? null : previous); } if (receipt) setLastCommit(receipt); setRevision(value => value + 1); } }}>{children}</Context.Provider>;
}
export function useCustomerWorkspace(): CustomerWorkspaceState {
  const value = useContext(Context); if (!value) throw new Error("CustomerWorkspaceProvider is required"); return value;
}
export function useOptionalCustomerWorkspace(): CustomerWorkspaceState | null { return useContext(Context); }
