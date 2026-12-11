import "server-only";

/**
 * F78 (owner 10.12.2026): unsaved form input that survives the automatic lock or "switch employee". It is kept only in
 * the memory of this server process — never in the database, on disk or in the browser — and only its own employee gets
 * it back, once, after signing in again. An explicit sign-out, eight hours or a restart of the application discard it.
 */
export interface ParkedDrafts { readonly path: string; readonly drafts: Readonly<Record<string, unknown>> }
interface Entry extends ParkedDrafts { readonly parkedAt: number }

export const PARKED_DRAFTS_TTL_MS = 8 * 60 * 60_000;
export const PARKED_DRAFTS_MAX_BYTES = 256 * 1024;
const MAX_EMPLOYEES = 200;
const sourceIds = /^[a-z][a-z0-9-]{1,39}$/;

const store: Map<string, Entry> = ((globalThis as { __reschuheParkedDrafts?: Map<string, Entry> }).__reschuheParkedDrafts ??= new Map());

function sweep(now: number) { for (const [employee, entry] of store) if (now - entry.parkedAt >= PARKED_DRAFTS_TTL_MS) store.delete(employee); }

/** Validates the shape and the size; a path is a same-origin app path, a draft id names the form it belongs to. */
export function parsedDrafts(path: unknown, drafts: unknown): ParkedDrafts | null {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 512 || /[\s\\]/.test(path)) return null;
  if (!drafts || typeof drafts !== "object" || Array.isArray(drafts)) return null;
  const entries = Object.entries(drafts as Record<string, unknown>);
  if (entries.length < 1 || entries.length > 10 || !entries.every(([id, value]) => sourceIds.test(id) && value !== undefined)) return null;
  if (Buffer.byteLength(JSON.stringify(drafts), "utf8") > PARKED_DRAFTS_MAX_BYTES) return null;
  return { path, drafts: drafts as Record<string, unknown> };
}

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** Two tabs of one person park in turn: each form's drafts are merged by their key, the later tab's value wins. */
function mergedSource(earlier: unknown, later: unknown): unknown {
  if (!plain(earlier) || !plain(later)) return later;
  if (plain(earlier.drafts) && plain(later.drafts)) return { ...earlier, ...later, drafts: { ...earlier.drafts, ...later.drafts }, active: later.active ?? earlier.active ?? null };
  return { ...earlier, ...later };
}

/**
 * Keeps the drafts of one employee. Several tabs of the same person may park before one lock (F78, owner 11.12):
 * the drafts are merged, and the page of the last tab to park opens after the next sign-in.
 */
export function parkDrafts(employeeId: string, parked: ParkedDrafts, now = Date.now()) {
  sweep(now);
  const earlier = store.get(employeeId);
  if (!earlier && store.size >= MAX_EMPLOYEES) return false;
  const drafts: Record<string, unknown> = { ...earlier?.drafts };
  for (const [id, value] of Object.entries(parked.drafts)) drafts[id] = id in drafts ? mergedSource(drafts[id], value) : value;
  if (Buffer.byteLength(JSON.stringify(drafts), "utf8") > PARKED_DRAFTS_MAX_BYTES) return false;
  store.set(employeeId, { path: parked.path, drafts, parkedAt: now });
  return true;
}

/** Hands the drafts back once, to the same employee only. */
export function takeDrafts(employeeId: string, now = Date.now()): ParkedDrafts | null {
  sweep(now);
  const entry = store.get(employeeId);
  store.delete(employeeId);
  return entry ? { path: entry.path, drafts: entry.drafts } : null;
}

export function discardDrafts(employeeId: string) { store.delete(employeeId); }
