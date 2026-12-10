"use client";

import { peekRestoredDraft, useConsumedDraft, useDraftSource } from '@/staff-access/draft-parking';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AccessPermission, AccessSession } from '@/staff-access/access-contract';
import { accessInvalidatedEvent, businessPrivacyFault, businessPrivacyRecoveryEvent, businessPrivacyResetEvent, invalidateBusinessPrivacy, suspendBusinessTransport } from '@/staff-access/access-events';
import { useCustomerWorkspace } from '@/customer-workspace/customer-workspace-provider';
import { useWorkspace } from '@/workspaces/workspace-provider';
import type { OrderApiResponse, OrderErrorCode, OrderMutationResult, OrderOperation } from './order-contract';
import { orderReceipt } from './order-receipt';
import { discardUnsubmittedOrderForms, freezeOrderCommand, isOrderEditorDirty, type OrderEditorDraft, type PendingOrderCommand } from './order-editor';

export type OrderReadOperation = 'search-orders' | 'get-order' | 'review-order' | 'search-assets' | 'get-asset' | 'asset-history';
type ApiOperation = OrderReadOperation | OrderOperation;
export class OrderRequestError extends Error { constructor(readonly code: OrderErrorCode | 'INVALID_REQUEST' | 'ABORTED', readonly uncertain = false) { super(code); this.name = 'OrderRequestError'; } }
export type OrderListState = { query: string; lifecycle: 'all' | 'Draft' | 'Registered' | 'Accepted' | 'HandedOver'; offset: number; selectedId: string | null; scrollY: number };
const emptyList: OrderListState = { query: '', lifecycle: 'all', offset: 0, selectedId: null, scrollY: 0 };
const readOperations = new Set<string>(['search-orders', 'get-order', 'review-order', 'search-assets', 'get-asset', 'asset-history']);
function permissionFor(operation: ApiOperation): AccessPermission { if (operation.includes('asset')) return operation === 'search-assets' ? 'assets:select' : 'assets:read'; if (operation === 'create-draft') return 'orders:create'; if (operation === 'register-order' || operation === 'review-order') return 'orders:register'; return readOperations.has(operation) ? 'orders:read' : 'orders:update'; }
export type ExternalDraftSource = { readonly dirty: boolean; readonly origins: readonly string[]; readonly pending: boolean; readonly discardUnsubmitted: () => void };
type WorkspaceState = {
 externalOrigins: readonly string[]; externalPending: boolean; registerExternalDraftSource: (id: string, source: ExternalDraftSource | null) => void; confirmExternalDiscard: (discard: () => void) => void; ready: boolean; fault: OrderRequestError['code'] | null; revision: number; forms: Readonly<Record<string, OrderEditorDraft>>; commands: Readonly<Record<string, PendingOrderCommand>>; errors: Readonly<Record<string, OrderRequestError['code']>>; lastCommit: OrderMutationResult | null; hasDirtyDrafts: boolean; navigationNotice: boolean; pendingNavigation: boolean;
 request: <T>(operation: ApiOperation, body: object, options?: { signal?: AbortSignal }) => Promise<T>;
 runCommand: (key: string, operation: OrderOperation, body: object, origin: string, expectedForm?: OrderEditorDraft) => Promise<OrderMutationResult | null>;
 retryCommand: (key: string) => Promise<OrderMutationResult | null>;
 hasPermission: (permission: AccessPermission) => boolean; hasOpenWork: (orderId: string) => boolean; putForm: (form: OrderEditorDraft) => void; discardForm: (key: string) => void; refresh: () => void;
 listState: (scope: string) => OrderListState; updateList: (scope: string, patch: Partial<OrderListState>) => void;
 requestNavigation: (action: () => void, keys?: readonly string[]) => void; requestGlobalNavigation: (action: () => void) => void; stay: () => void; discardAndNavigate: () => void; resume: (origin: string) => void;
};
const validResponseErrors = new Set<string>(["INVALID_INPUT","INVALID_CREDENTIALS","RATE_LIMITED","UNAUTHENTICATED","FORBIDDEN","REAUTHENTICATION_REQUIRED","PASSWORD_CHANGE_REQUIRED","CONFLICT","LAST_ADMINISTRATOR","ALREADY_BOOTSTRAPPED","SETUP_REQUIRED","STORAGE_UNAVAILABLE","SCHEMA_INCOMPATIBLE","INVALID_REQUEST","NOT_FOUND","INVALID_RELATION","ARCHIVED","LIMIT_REACHED","COMMAND_EXPIRED","REVIEW_REQUIRED","EMPTY_ORDER","ASSET_ACTIVE","DUPLICATE_ASSET","IMMUTABLE_ORDER"]);
const Context = createContext<WorkspaceState | null>(null);
const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;
/** The keyed staff boundary owns this RAM. No customer payload is stored in browser persistence. */
/** F78: only well-formed order forms are taken back; anything else starts empty. */
function restoredOrderForms(value: unknown): Readonly<Record<string, OrderEditorDraft>> {
 if (!value || typeof value !== 'object') return {};
 return Object.fromEntries(Object.entries(value as Record<string, OrderEditorDraft>).filter(([key, form]) => form && typeof form === 'object' && form.key === key && typeof form.orderId === 'string' && typeof form.origin === 'string' && typeof form.baseline === 'string' && form.values && typeof form.values === 'object'));
}
export function OrderWorkspaceProvider({ session, ready, revalidateAccess, children }: { session: AccessSession; ready: boolean; revalidateAccess: () => Promise<void>; children: ReactNode }) {
 const { enabled: demo, isDemoEnabled } = useWorkspace();
 const customers = useCustomerWorkspace();
 const hydrated = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
 const clientReady = ready && hydrated;
 // F78: unsaved order forms parked before the lock come back for the same employee (on the page they were on).
 const [forms, setForms] = useState<Readonly<Record<string, OrderEditorDraft>>>(() => restoredOrderForms(peekRestoredDraft('orders')));
 useConsumedDraft('orders');
 const formStore = useRef(forms);
 const [commands, setCommands] = useState<Readonly<Record<string, PendingOrderCommand>>>({});
 const commandStore = useRef(commands);
 const [errors, setErrors] = useState<WorkspaceState['errors']>({});
 const [lists, setLists] = useState<Readonly<Record<string, OrderListState>>>({});
 const [revision, setRevision] = useState(0);
 const [lastCommit, setLastCommit] = useState<OrderMutationResult | null>(null);
 const [fault, setFault] = useState<WorkspaceState['fault']>(null);
 const [navigationNotice, setNavigationNotice] = useState(false);
 const [pendingNavigation, setPendingNavigation] = useState<{ action: () => void; keys: readonly string[]; customers: boolean; external: readonly string[]; discard?: () => void } | null>(null);
 const [externalSources, setExternalSources] = useState<Readonly<Record<string, ExternalDraftSource>>>({});
 const externalStore = useRef(externalSources);
 const registerExternalDraftSource = useCallback((id: string, source: ExternalDraftSource | null) => { const next = { ...externalStore.current }; if (source) next[id] = source; else delete next[id]; externalStore.current = next; setExternalSources(next); }, []);
 const mounted = useRef(true); const securityReset = useRef(false); const epoch = useRef(0); const actor = useRef(session.contextId);
 const current = useRef({ session, ready: clientReady });
 const pending = useRef(new Map<AbortController, boolean>());
 const pathname = usePathname(); const previousPath = useRef(pathname); const router = useRouter();
 const changeForms = useCallback((next: Readonly<Record<string, OrderEditorDraft>>) => { formStore.current = next; setForms(next); }, []);
 const changeCommands = useCallback((next: Readonly<Record<string, PendingOrderCommand>>) => { commandStore.current = next; setCommands(next); }, []);
 useDraftSource('orders', () => { const unsaved = Object.values(formStore.current).filter(form => !commandStore.current[form.key] && isOrderEditorDirty(form)); return unsaved.length ? Object.fromEntries(unsaved.map(form => [form.key, form])) : null; });
 const hasDirtyDrafts = Object.values(forms).some(isOrderEditorDirty) || Object.keys(commands).length > 0 || Object.values(externalSources).some(source => source.dirty);
 useLayoutEffect(() => { current.current = { session, ready: clientReady }; if (!clientReady || demo) for (const [controller, write] of pending.current) if (!write) controller.abort(); }, [session, clientReady, demo]);
 useEffect(() => { mounted.current = true; const controllers = pending.current; return () => { mounted.current = false; epoch.current += 1; for (const controller of controllers.keys()) controller.abort(); controllers.clear(); formStore.current = {}; commandStore.current = {}; }; }, []);
 useEffect(() => { if (previousPath.current === pathname) return; previousPath.current = pathname; queueMicrotask(() => { if (mounted.current) setNavigationNotice(hasDirtyDrafts); }); }, [pathname, hasDirtyDrafts]);
 const clearPrivate = useCallback((code: WorkspaceState['fault']) => { epoch.current += 1; for (const controller of pending.current.keys()) controller.abort(); changeForms({}); changeCommands({}); setLists({}); setErrors({}); setLastCommit(null); setPendingNavigation(null); setNavigationNotice(false); setFault(code); }, [changeCommands, changeForms]);
 useEffect(() => { const reset = () => { securityReset.current = true; clearPrivate('UNAUTHENTICATED'); }; window.addEventListener(accessInvalidatedEvent, reset); return () => window.removeEventListener(accessInvalidatedEvent, reset); }, [clearPrivate]);
 useEffect(() => { const reset = (event: Event) => clearPrivate(businessPrivacyFault(event)); const recover = () => { setFault(null); setRevision(value => value + 1); }; window.addEventListener(businessPrivacyResetEvent, reset); window.addEventListener(businessPrivacyRecoveryEvent, recover); return () => { window.removeEventListener(businessPrivacyResetEvent, reset); window.removeEventListener(businessPrivacyRecoveryEvent, recover); }; }, [clearPrivate]);
 useEffect(() => { if (!hasDirtyDrafts) return; const warn = (event: BeforeUnloadEvent) => { if (securityReset.current || !mounted.current || !current.current.ready) return; event.preventDefault(); event.returnValue = ''; }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [hasDirtyDrafts]);
 const request = useCallback(async <T,>(operation: ApiOperation, body: object, options?: { signal?: AbortSignal }): Promise<T> => {
  const snapshot = current.current; if (options?.signal?.aborted || isDemoEnabled() || !mounted.current || !snapshot.ready || snapshot.session.contextId !== actor.current) throw new OrderRequestError('ABORTED');
  if (!snapshot.session.permissions.includes(permissionFor(operation))) throw new OrderRequestError('FORBIDDEN');
  const requestEpoch = epoch.current; const controller = new AbortController(); const write = !readOperations.has(operation); pending.current.set(controller, write);
  const abort = () => controller.abort(); options?.signal?.addEventListener('abort', abort, { once: true });
  try {
   const response = await fetch(`/api/order-workspace/${operation}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': snapshot.session.csrfToken }, body: JSON.stringify(body), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
   const result = await response.json() as OrderApiResponse<T>;
   if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean' || (result.ok ? !Object.hasOwn(result, 'data') : typeof result.error !== 'string' || !validResponseErrors.has(result.error))) throw new Error('Malformed response');

   if (!mounted.current || epoch.current !== requestEpoch || actor.current !== snapshot.session.contextId) throw new OrderRequestError('ABORTED');
   if (!result.ok) { if (['UNAUTHENTICATED', 'FORBIDDEN', 'STORAGE_UNAVAILABLE', 'SCHEMA_INCOMPATIBLE'].includes(result.error)) { invalidateBusinessPrivacy(result.error as 'UNAUTHENTICATED' | 'FORBIDDEN' | 'STORAGE_UNAVAILABLE' | 'SCHEMA_INCOMPATIBLE'); void revalidateAccess(); } throw new OrderRequestError(result.error); }
   if (!response.ok) throw new Error('Unexpected response');
   return result.data;
  } catch (caught) {
   if (caught instanceof OrderRequestError) throw caught;
   if (controller.signal.aborted || !mounted.current || epoch.current !== requestEpoch) throw new OrderRequestError('ABORTED');
   if (!write) suspendBusinessTransport();
   throw new OrderRequestError('STORAGE_UNAVAILABLE', write);
  } finally { pending.current.delete(controller); options?.signal?.removeEventListener('abort', abort); }
 }, [isDemoEnabled, revalidateAccess]);
 const execute = useCallback(async (command: PendingOrderCommand): Promise<OrderMutationResult | null> => {
  const owns = () => commandStore.current[command.key]?.body.commandId === command.body.commandId && commandStore.current[command.key]?.operation === command.operation;
  if (!owns()) return null;
  const locked = freezeOrderCommand({ ...command, state: 'pending' }); changeCommands({ ...commandStore.current, [command.key]: locked });
  try {
   const acknowledgement = await request<unknown>(command.operation, command.body);
   if (!owns() || !mounted.current) return null;
   if (!current.current.ready || isDemoEnabled()) { changeCommands({ ...commandStore.current, [command.key]: freezeOrderCommand({ ...command, state: 'unknown' }) }); return null; }
   const receipt = orderReceipt(acknowledgement, command);
   if (!receipt) throw new OrderRequestError('STORAGE_UNAVAILABLE', true);
   const next = { ...commandStore.current }; delete next[command.key]; changeCommands(next);
   const nextForms = { ...formStore.current }; delete nextForms[command.key]; changeForms(nextForms);
   setErrors(previous => { const nextErrors = { ...previous }; delete nextErrors[command.key]; return nextErrors; });
   setLastCommit(receipt); setRevision(value => value + 1); return receipt;
  } catch (caught) {
   if (!owns() || !mounted.current) return null;
   if (caught instanceof OrderRequestError && caught.code === 'ABORTED') return null;
   if (caught instanceof OrderRequestError && caught.uncertain) changeCommands({ ...commandStore.current, [command.key]: freezeOrderCommand({ ...command, state: 'unknown' }) });
   else { const next = { ...commandStore.current }; delete next[command.key]; changeCommands(next); setErrors(previous => ({ ...previous, [command.key]: caught instanceof OrderRequestError ? caught.code : 'STORAGE_UNAVAILABLE' })); }
   return null;
  }
 }, [changeCommands, changeForms, isDemoEnabled, request]);
 function dirtyKeys() { return [...new Set([...Object.values(formStore.current).filter(isOrderEditorDirty).map(form => form.key), ...Object.keys(commandStore.current)])]; }
 function requestNavigation(action: () => void, scope?: readonly string[]) { const keys = dirtyKeys().filter(key => !scope || scope.includes(key)); if (keys.length) setPendingNavigation({ action, keys, customers: false, external: [] }); else action(); }
 function requestGlobalNavigation(action: () => void) { const keys = dirtyKeys(); const external = Object.keys(externalStore.current).filter(id => externalStore.current[id]?.dirty); if (keys.length || external.length) setPendingNavigation({ action, keys, customers: customers.hasDirtyDrafts, external }); else customers.requestNavigation(action); }
 return <Context.Provider value={{ externalOrigins: [...new Set(Object.values(externalSources).flatMap(source => source.dirty ? source.origins : []))], externalPending: Object.values(externalSources).some(source => source.pending), registerExternalDraftSource, confirmExternalDiscard: discard => setPendingNavigation({ action: () => {}, keys: [], customers: false, external: [], discard }), ready: clientReady && !demo && !fault, fault, revision, forms, commands, errors, lastCommit, hasDirtyDrafts, navigationNotice, pendingNavigation: pendingNavigation !== null, request, hasPermission: permission => ready && session.permissions.includes(permission), hasOpenWork: orderId => Object.values(formStore.current).some(form => form.orderId === orderId) || Object.values(commandStore.current).some(command => command.body.id === orderId), putForm: form => { if (commandStore.current[form.key]) return; changeForms({ ...formStore.current, [form.key]: form }); }, discardForm: key => { if (commandStore.current[key]) return; const next = { ...formStore.current }; delete next[key]; changeForms(next); const nextCommands = { ...commandStore.current }; delete nextCommands[key]; changeCommands(nextCommands); setErrors(previous => { const nextErrors = { ...previous }; delete nextErrors[key]; return nextErrors; }); }, refresh: () => { setFault(null); setRevision(value => value + 1); }, runCommand: async (key, operation, body, origin, expectedForm) => { if (commandStore.current[key] || (expectedForm && formStore.current[key] !== expectedForm)) return null; const command = freezeOrderCommand({ key, operation, body: { ...body }, state: 'pending', origin }); changeCommands({ ...commandStore.current, [key]: command }); setErrors(previous => { const next = { ...previous }; delete next[key]; return next; }); return execute(command); }, retryCommand: key => { const command = commandStore.current[key]; return command ? execute(command) : Promise.resolve(null); }, listState: scope => lists[scope] ?? emptyList, updateList: (scope, patch) => setLists(previous => ({ ...previous, [scope]: { ...(previous[scope] ?? emptyList), ...patch } })), requestNavigation, requestGlobalNavigation, stay: () => setPendingNavigation(null), discardAndNavigate: () => { const navigation = pendingNavigation; if (!navigation) return; changeForms(discardUnsubmittedOrderForms(formStore.current, commandStore.current, navigation.keys)); setErrors(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !navigation.keys.includes(key)))); if (navigation.customers) customers.discardAllDrafts(); for (const id of navigation.external) externalStore.current[id]?.discardUnsubmitted(); navigation.discard?.(); setPendingNavigation(null); setNavigationNotice(Object.keys(commandStore.current).length > 0 || Object.values(externalStore.current).some(source => source.pending)); navigation.action(); }, resume: origin => { setNavigationNotice(false); router.push(origin); } }}>{children}</Context.Provider>;
}
export function useOrderWorkspace(): WorkspaceState { const value = useContext(Context); if (!value) throw new Error('OrderWorkspaceProvider is required'); return value; }
export function useOptionalOrderWorkspace(): WorkspaceState | null { return useContext(Context); }
