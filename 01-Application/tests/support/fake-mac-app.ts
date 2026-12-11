import type { Page } from '@playwright/test';

// The Mac app's keychain bridge (native/studio-app.m) is replaced by an in-memory stand-in held by the test
// process, so the sign-in screen, the server and sign-out are checked end to end. Touch ID itself is a manual
// check in the installed app (05-Test-Reports/s10-mac-app).
type Stored = { employeeId: string; displayName: string; token: string };
export async function fakeMacApp(page: Page, options: { touchId?: () => boolean } = {}) {
  const items = new Map<string, Stored>();
  const calls: string[] = [];
  await page.exposeFunction('__rsKeychainTest', (message: Record<string, string>) => {
    calls.push(message.op!);
    const allowed = options.touchId?.() ?? true;
    if (message.op === 'list') return { ok: true, entries: [...items.values()].map(({ employeeId, displayName }) => ({ employeeId, displayName })) };
    if (message.op === 'forget') { items.delete(message.employeeId!); return { ok: true }; }
    if (message.op === 'replace') { const item = items.get(message.employeeId!); if (!item) return { ok: false }; item.token = message.token!; return { ok: true }; }
    if (!allowed) return { ok: false };
    if (message.op === 'store') { items.set(message.employeeId!, { employeeId: message.employeeId!, displayName: message.displayName!, token: message.token! }); return { ok: true }; }
    if (message.op === 'unlock') { const item = items.get(message.employeeId!); return item ? { ok: true, token: item.token } : { ok: false }; }
    return { ok: false };
  });
  await page.addInitScript(() => {
    const bridge = { postMessage: (message: unknown) => (window as unknown as { __rsKeychainTest: (value: unknown) => Promise<unknown> }).__rsKeychainTest(message) };
    Object.defineProperty(window, 'webkit', { value: { messageHandlers: { rsKeychain: bridge } }, configurable: true });
  });
  return { items, calls };
}
