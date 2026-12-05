"use client";

// Bridge to ReSchuhe Studio OS.app (native/studio-app.m). Present only inside the Mac app; in a browser every
// call is a no-op, so remembered sign-in is never offered there. The device token stays in the macOS keychain
// and is released to this page only after Touch ID; the page never stores it.
interface KeychainHandler { postMessage(message: unknown): Promise<unknown> }
export interface RememberedEntry { employeeId: string; displayName: string }

const idPattern = /^[0-9a-f-]{36}$/i;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function handler(): KeychainHandler | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { webkit?: { messageHandlers?: { rsKeychain?: KeychainHandler } } }).webkit?.messageHandlers?.rsKeychain;
  return candidate && typeof candidate.postMessage === "function" ? candidate : null;
}
async function call(message: Record<string, string>): Promise<Record<string, unknown> | null> {
  const bridge = handler();
  if (!bridge) return null;
  try {
    const reply = await bridge.postMessage(message);
    return reply && typeof reply === "object" ? reply as Record<string, unknown> : null;
  } catch { return null; }
}

export function macKeychainAvailable(): boolean { return handler() !== null; }

export async function rememberedEntries(): Promise<RememberedEntry[]> {
  const reply = await call({ op: "list" });
  if (!reply || !Array.isArray(reply.entries)) return [];
  return reply.entries.filter((entry): entry is RememberedEntry => !!entry && typeof entry === "object"
    && typeof (entry as RememberedEntry).employeeId === "string" && idPattern.test((entry as RememberedEntry).employeeId)
    && typeof (entry as RememberedEntry).displayName === "string" && (entry as RememberedEntry).displayName.length > 0
    && (entry as RememberedEntry).displayName.length <= 120);
}

/** Asks for Touch ID once and stores the token; false when cancelled or unavailable. */
export async function storeRemembered(entry: RememberedEntry, deviceToken: string, reason: string): Promise<boolean> {
  if (!idPattern.test(entry.employeeId) || !tokenPattern.test(deviceToken)) return false;
  return (await call({ op: "store", employeeId: entry.employeeId, displayName: entry.displayName, token: deviceToken, reason }))?.ok === true;
}

/** Touch ID, then the stored token; null when cancelled, failed or missing. */
export async function unlockRemembered(employeeId: string, reason: string): Promise<string | null> {
  if (!idPattern.test(employeeId)) return null;
  const reply = await call({ op: "unlock", employeeId, reason });
  return reply?.ok === true && typeof reply.token === "string" && tokenPattern.test(reply.token) ? reply.token : null;
}

/** Saves the rotated token right after a successful exchange (no second Touch ID). */
export async function replaceRemembered(employeeId: string, deviceToken: string): Promise<boolean> {
  if (!idPattern.test(employeeId) || !tokenPattern.test(deviceToken)) return false;
  return (await call({ op: "replace", employeeId, token: deviceToken }))?.ok === true;
}

export async function forgetRemembered(employeeId: string): Promise<void> {
  if (idPattern.test(employeeId)) await call({ op: "forget", employeeId });
}
