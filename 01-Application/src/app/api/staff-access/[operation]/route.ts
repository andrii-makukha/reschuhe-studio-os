import { NextRequest, NextResponse } from 'next/server';
import { accessRoles, type AccessErrorCode, type AccessRole, type AccessLocale } from '@/staff-access/access-contract';
import { watchAccess, notifyAccessChanged } from '@/server/staff-access-http/access-notifications';
import { revealRecoveryLauncher } from '@/server/staff-access-http/reveal-recovery';
import { staffAccessRuntime } from '@/server/staff-access-http/access-runtime';
import { discardDrafts, parkDrafts, parsedDrafts, takeDrafts } from '@/server/staff-access/parked-drafts';
import { AccessRequestError, SESSION_COOKIE, LOGIN_COOKIE, accessCookieOptions, assertAccessRequest, readAccessBody, assertBodyKeys, loginChallenge, assertLoginCsrf, constantTimeTextEqual, getAccessRuntime } from '@/server/staff-access-http/request-guards';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Context = { params: Promise<{ operation: string }> };
const errorCodes: readonly AccessErrorCode[] = ['INVALID_INPUT','INVALID_CREDENTIALS','RATE_LIMITED','UNAUTHENTICATED','FORBIDDEN','REAUTHENTICATION_REQUIRED','PASSWORD_CHANGE_REQUIRED','CONFLICT','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE'];
function response<T>(data: T, status = 200) {
  const result = NextResponse.json({ ok: true, data }, { status });
  result.headers.set('Cache-Control', 'private, no-store, max-age=0'); result.headers.set('Pragma', 'no-cache'); result.headers.set('Vary', 'Cookie');
  return result;
}
function failure(error: unknown) {
  let code: AccessErrorCode | 'INVALID_REQUEST' = 'STORAGE_UNAVAILABLE';
  let status = 503;
  if (error instanceof AccessRequestError) { code = error.status === 503 ? 'STORAGE_UNAVAILABLE' : 'INVALID_REQUEST'; status = error.status; }
  else if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && errorCodes.includes(error.code as AccessErrorCode)) {
    code = error.code as AccessErrorCode;
    status = code === 'INVALID_INPUT' ? 400 : code === 'INVALID_CREDENTIALS' || code === 'UNAUTHENTICATED' ? 401 : code === 'RATE_LIMITED' ? 429 : ['FORBIDDEN','REAUTHENTICATION_REQUIRED','PASSWORD_CHANGE_REQUIRED'].includes(code) ? 403 : ['CONFLICT','LAST_ADMINISTRATOR','ALREADY_BOOTSTRAPPED'].includes(code) ? 409 : 503;
  }
  const result = NextResponse.json({ ok: false, error: code }, { status });
  result.headers.set('Cache-Control', 'private, no-store, max-age=0'); result.headers.set('Pragma', 'no-cache'); result.headers.set('Vary', 'Cookie');
  if (status === 429) result.headers.set('Retry-After','60');
  return result;
}
function text(body: Record<string, unknown>, key: string): string {
  const value = body[key]; if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 1024) throw new AccessRequestError(); return value;
}
function locale(body: Record<string, unknown>): AccessLocale {
  const value = body.locale; if (value !== 'de' && value !== 'ru') throw new AccessRequestError(); return value;
}
function roles(body: Record<string, unknown>): AccessRole[] {
  const value = body.roles;
  if (!Array.isArray(value) || value.length < 1 || value.length > accessRoles.length || value.some(role => typeof role !== 'string' || !accessRoles.includes(role as AccessRole)) || new Set(value).size !== value.length) throw new AccessRequestError();
  return value as AccessRole[];
}
function version(body: Record<string, unknown>): number {
  const value = body.expectedVersion; if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new AccessRequestError(); return value;
}
function token(request: NextRequest): string {
  const value = request.cookies.get(SESSION_COOKIE)?.value;
  if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw { code: 'UNAUTHENTICATED' };
  return value;
}
export async function GET(request: NextRequest, context: Context) {
  try {
    const { operation } = await context.params;
    const launch = getAccessRuntime(); assertAccessRequest(request, launch.origin, false);
    if (operation === 'session') {
      const challenge = loginChallenge(request.cookies.get(LOGIN_COOKIE)?.value, launch);
      let setupRequired = false; let session = null;
      try {
        const { service } = staffAccessRuntime();
        setupRequired = !service.getSetupState().bootstrapped;
        const value = request.cookies.get(SESSION_COOKIE)?.value;
        if (!setupRequired && value && /^[A-Za-z0-9_-]{43}$/.test(value)) session = service.getSession(value);
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'SETUP_REQUIRED') setupRequired = true;
        else throw error;
      }
      const result = response({ setupRequired, session, loginCsrfToken: challenge.token });
      result.cookies.set(LOGIN_COOKIE, challenge.nonce, { ...accessCookieOptions, maxAge: 600 });
      return result;
    }
    if (operation === 'profiles') {
      // F78: before sign-in, only names and "on shift". The Mac app may ask which tiles its remembered sign-ins belong to.
      const remembered = (request.nextUrl.searchParams.get('remembered') ?? '').split(',').filter(Boolean);
      if (remembered.length > 10 || remembered.some(id => !/^[0-9a-f-]{36}$/.test(id))) throw new AccessRequestError();
      return response(staffAccessRuntime().service.signInScreen(remembered));
    }
    const { service } = staffAccessRuntime(); const current = token(request);
    if (operation === 'watch') {
      const session = service.getSession(current);
      return watchAccess(request.signal, session?.contextId === request.nextUrl.searchParams.get('context') ? session?.employee.id : undefined);
    }
    if (operation === 'camera-devices') return response(await service.cameraDevices(current));
    if (operation === 'operators') return response({ employees: await service.listEmployees(current, 'operators') });
    if (operation === 'employees') return response({ employees: await service.listEmployees(current) });
    if (operation === 'security-events') return response({ events: await service.listSecurityEvents(current, { limit: 100 }) });
    return failure(new AccessRequestError(404));
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest, context: Context) {
  try {
    const { operation } = await context.params;
    const launch = getAccessRuntime(); assertAccessRequest(request, launch.origin, true);
    const body = await readAccessBody(request);
    const { service } = staffAccessRuntime();
    if (operation === 'reveal-recovery') {
      assertBodyKeys(body,[]);
      assertLoginCsrf(request.headers.get('x-csrf-token'),request.cookies.get(LOGIN_COOKIE)?.value,launch);
      await revealRecoveryLauncher();
      return response(null);
    }
    if (operation === 'login') {
      const byTile = Object.hasOwn(body,'tileId');
      assertBodyKeys(body,byTile?['tileId','password']:['login','password']);
      assertLoginCsrf(request.headers.get('x-csrf-token'), request.cookies.get(LOGIN_COOKIE)?.value, launch);
      const signedIn = await service.login(byTile ? { tileId: text(body,'tileId'), password: text(body,'password') } : { login: text(body,'login'), password: text(body,'password') });
      const result = response({ session: signedIn.session });
      result.cookies.set(SESSION_COOKIE, signedIn.token, { ...accessCookieOptions, maxAge: Math.max(1, Math.floor((signedIn.session.expiresAt - Date.now()) / 1000)) });
      result.cookies.set(LOGIN_COOKIE, '', { ...accessCookieOptions, maxAge: 0 });
      return result;
    }
    if (operation === 'resume-remembered') {
      // Same login CSRF as a password sign-in; the device token comes from the Mac's keychain after Touch ID.
      assertBodyKeys(body,['deviceToken']);
      assertLoginCsrf(request.headers.get('x-csrf-token'), request.cookies.get(LOGIN_COOKIE)?.value, launch);
      const resumed = await service.resumeRememberedSignIn(text(body,'deviceToken'));
      const result = response({ session: resumed.session, deviceToken: resumed.deviceToken });
      result.cookies.set(SESSION_COOKIE, resumed.token, { ...accessCookieOptions, maxAge: Math.max(1, Math.floor((resumed.session.expiresAt - Date.now()) / 1000)) });
      result.cookies.set(LOGIN_COOKIE, '', { ...accessCookieOptions, maxAge: 0 });
      return result;
    }
    const current = token(request); const session = service.getSession(current);
    if (!session) throw { code: 'UNAUTHENTICATED' };
    const csrf = request.headers.get('x-csrf-token');
    if (!csrf || !constantTimeTextEqual(csrf, session.csrfToken)) throw new AccessRequestError(403);
    if (operation === 'bind-camera') {
      assertBodyKeys(body,['employee','label','pem']);
      if(typeof body.pem!=='string')throw new AccessRequestError();
      return response(await service.changeCamera(current,{employee:text(body,'employee'),label:text(body,'label'),pem:body.pem}));
    }
    if (operation === 'revoke-camera') {
      assertBodyKeys(body,['fingerprint']);
      return response(await service.changeCamera(current,{fingerprint:text(body,'fingerprint')}));
    }
    if (operation === 'park-drafts') {
      // F78: kept for this employee before the lock or a switch; never written to disk.
      assertBodyKeys(body,['path','drafts']);
      const parked = parsedDrafts(body.path, body.drafts); if (!parked) throw new AccessRequestError();
      return response({ parked: parkDrafts(session.employee.id, parked) });
    }
    if (operation === 'clear-sign-in-pause') {
      // F78 (owner 11.12.2026): Management ends a sign-in pause early with a reason; written to the security log.
      assertBodyKeys(body,['reason']);
      return response(await service.clearSignInPause(current,{reason:text(body,'reason')}));
    }
    if (operation === 'take-drafts') { assertBodyKeys(body,[]); return response(takeDrafts(session.employee.id)); }
    if (operation === 'logout') {
      // "Switch employee" and the lock keep the parked drafts; an explicit sign-out discards them.
      const keys = Object.keys(body); if (keys.length > 1 || (keys.length === 1 && body.mode !== 'switch')) throw new AccessRequestError();
      if (body.mode !== 'switch') discardDrafts(session.employee.id);
      await service.logout(current, { keepRemembered: body.mode === 'switch' });
      const result = response(null); result.cookies.set(SESSION_COOKIE,'',{...accessCookieOptions,maxAge:0}); return result;
    }
    if (operation === 'remember-sign-in') { assertBodyKeys(body,[]); return response(await service.rememberSignIn(current)); }
    if (operation === 'activity') { assertBodyKeys(body,[]); return response({session:service.getSession(current,{touch:true})}); }
    if (operation === 'reauthenticate') { assertBodyKeys(body,['currentPassword']); return response({session:await service.reauthenticate(current,text(body,'currentPassword'))}); }
    if (operation === 'change-password') {
      assertBodyKeys(body,['currentPassword','newPassword','commandId']);
      await service.changeOwnPassword(current,{currentPassword:text(body,'currentPassword'),newPassword:text(body,'newPassword'),commandId:text(body,'commandId')});
      const result=response(null);result.cookies.set(SESSION_COOKIE,'',{...accessCookieOptions,maxAge:0});return result;
    }
    if (operation === 'profile') {
      assertBodyKeys(body,['displayName','locale','expectedVersion','commandId']);
      return response({session:await service.updateOwnProfile(current,{displayName:body.displayName === undefined?session.employee.displayName:text(body,'displayName'),locale:locale(body),expectedVersion:version(body),commandId:text(body,'commandId')})});
    }
    if (operation === 'create-employee') {
      assertBodyKeys(body,['login','displayName','locale','roles','password','commandId']);
      return response({employee:await service.createEmployee(current,{login:text(body,'login'),displayName:text(body,'displayName'),locale:locale(body),roles:roles(body),password:text(body,'password'),commandId:text(body,'commandId')})},201);
    }
    if (operation === 'reset-staff-password') {
      assertBodyKeys(body,['id','expectedVersion','password','commandId']);
      const id=text(body,'id');
      await service.resetStaffPassword(current,{id,expectedVersion:version(body),password:text(body,'password'),commandId:text(body,'commandId')});
      notifyAccessChanged(id);
      return response(null);
    }
    if (operation === 'update-employee') {
      assertBodyKeys(body,['id','displayName','locale','roles','active','expectedVersion','commandId']);
      if (typeof body.active !== 'boolean') throw new AccessRequestError();
      const employee = await service.updateEmployee(current,{id:text(body,'id'),displayName:text(body,'displayName'),locale:locale(body),roles:roles(body),active:body.active,expectedVersion:version(body),commandId:text(body,'commandId')});
      notifyAccessChanged(employee.id);
      return response({ employee });
    }
    return failure(new AccessRequestError(404));
  } catch (error) { return failure(error); }
}
