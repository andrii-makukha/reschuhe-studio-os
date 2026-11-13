import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const MAX_ACCESS_BODY_BYTES = 16 * 1024;
export const SESSION_COOKIE = 'rs-studio-session';
export const LOGIN_COOKIE = 'rs-studio-login-challenge';
export class AccessRequestError extends Error {
  constructor(readonly status = 400) { super('INVALID_REQUEST'); }
}
export function getAccessRuntime(environment: Readonly<Record<string, string | undefined>> = process.env) {
  const origin = environment.RS_LOCAL_ORIGIN;
  const instanceId = environment.RS_RUNTIME_INSTANCE;
  if (!origin || !/^http:\/\/127\.0\.0\.1:[0-9]{4,5}$/.test(origin)
    || !instanceId || !/^[0-9a-f-]{36}$/i.test(instanceId)) throw new AccessRequestError(503);
  const port = Number(new URL(origin).port);
  if (port < 1024 || port > 65535) throw new AccessRequestError(503);
  return { origin, instanceId };
}
/** Exact launch origin, never a trusted-header bypass. Browser mutations require Origin. */
export function assertAccessRequest(request: Request, origin: string, mutation: boolean): void {
  const expected = new URL(origin);
  const suppliedUrl = new URL(request.url);
  // NextRequest/NextURL canonicalizes 127.0.0.1 to localhost. The raw Host remains exact and authoritative.
  const internalUrlMatches = suppliedUrl.origin === origin || (suppliedUrl.protocol === expected.protocol
    && suppliedUrl.hostname === 'localhost' && suppliedUrl.port === expected.port);
  if (!internalUrlMatches || request.headers.get('host') !== expected.host) throw new AccessRequestError(403);
  const suppliedOrigin = request.headers.get('origin');
  if ((mutation && suppliedOrigin !== origin) || (suppliedOrigin !== null && suppliedOrigin !== origin)) throw new AccessRequestError(403);
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin' && site !== 'none') throw new AccessRequestError(403);
  for (const [header, expectedValue] of [['x-forwarded-host', expected.host], ['x-forwarded-proto', expected.protocol.slice(0, -1)], ['x-forwarded-port', expected.port]] as const) {
    const value = request.headers.get(header);
    if (value !== null && value !== expectedValue) throw new AccessRequestError(403);
  }
}
export async function readAccessBody(request: Request, { maxKeys = 12 }: { maxKeys?: number } = {}): Promise<Record<string, unknown>> {
  if (!Number.isSafeInteger(maxKeys) || maxKeys < 1 || maxKeys > 32) throw new AccessRequestError(503);
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) throw new AccessRequestError(415);
  try {
    const bytes=await readLimitedBytes(request,MAX_ACCESS_BODY_BYTES);
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > maxKeys) throw new AccessRequestError();
    return value as Record<string, unknown>;
  } catch (error) { if (error instanceof AccessRequestError) throw error; throw new AccessRequestError(); }
}
export async function readLimitedBytes(request: Request,maxBytes: number) {
  const encoding = request.headers.get('content-encoding');
  if (encoding !== null && encoding !== 'identity') throw new AccessRequestError(415);
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) throw new AccessRequestError(413);
  if (!request.body) throw new AccessRequestError();
  const reader = request.body.getReader();
  const pieces: Uint8Array[] = []; let total = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) { await reader.cancel(); throw new AccessRequestError(413); }
      pieces.push(part.value);
    }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const piece of pieces) { bytes.set(piece, offset); offset += piece.byteLength; }
    return bytes;
  } finally { reader.releaseLock(); }
}
export function assertBodyKeys(body: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new AccessRequestError();
}
export function constantTimeTextEqual(left: string, right: string): boolean {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
export function loginChallenge(previous: string | undefined, runtime: { origin: string; instanceId: string }) {
  const nonce = previous && /^[A-Za-z0-9_-]{43}$/.test(previous) ? previous : randomBytes(32).toString('base64url');
  const token = createHmac('sha256', nonce).update(`login|${runtime.origin}|${runtime.instanceId}`).digest('base64url');
  return { nonce, token };
}
export function assertLoginCsrf(header: string | null, nonce: string | undefined, runtime: { origin: string; instanceId: string }): void {
  if (!nonce || !/^[A-Za-z0-9_-]{43}$/.test(nonce) || !header || !constantTimeTextEqual(header, loginChallenge(nonce, runtime).token)) throw new AccessRequestError(403);
}
/** Secure loopback cookies were round-trip verified in Chromium and WebKit. LAN/HTTPS/app policy is separate. */
export const accessCookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: true, path: '/' };
export function safeReturnPath(value: string | null): string {
  if (!value || !/^\/(?:operations|shifts|customers|organizations|orders|processing|documents|invoices|communication|finance|reports|settings)(?:\/[a-zA-Z0-9-]+)?$/.test(value)) return '/operations';
  return value;
}
