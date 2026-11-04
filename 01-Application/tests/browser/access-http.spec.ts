import { expect, test, type APIResponse } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import { accessCommand, accessFixture, accessOrigin, sessionState, signIn } from '../support/access-browser';

const endpoint=(operation:string)=>`${accessOrigin}/api/staff-access/${operation}`;
async function expectPageRedirect(response:APIResponse,destination:string){
  if(response.status()===307){expect(response.headers().location).toBe(destination);return;}
  // Next serializes the server redirect digest when a client root boundary has already flushed.
  expect(response.status()).toBe(200);const html=await response.text();
  expect(html.includes('NEXT_REDIRECT;replace;'+destination+';307;')).toBe(true);
  expect(html.includes('workspaceId')).toBe(false);
  expect(response.headers()['cache-control']).toContain('no-store');
}
test('anonymous requests cannot read employees or bypass protected pages, registration or setup',async({page})=>{
  const state=await sessionState(page.request);expect(state.setupRequired).toBe(false);expect(state.session).toBeNull();
  for(const operation of ['employees','security-events']) expect((await page.request.get(endpoint(operation))).status()).toBe(401);
  for(const route of ['/finance','/customers/demo-customer-001','/orders/demo-order-001?auth=off']){
    const response=await page.request.get(accessOrigin+route,{maxRedirects:0});
    await expectPageRedirect(response,'/login');
  }
  for(const operation of ['bootstrap','register']){
    const response=await page.request.post(endpoint(operation),{headers:{Origin:accessOrigin,'X-CSRF-Token':state.loginCsrfToken},data:{}});
    expect([401,404]).toContain(response.status());
  }
  await page.goto('/login?returnTo=https://evil.example');
  expect(new URL(page.url()).origin).toBe(accessOrigin);
});

test('actual HTTP rejects missing/null/foreign Origin, forged CSRF, authority fields and oversized bodies',async({page})=>{
  await signIn(page);
  const state=await sessionState(page.request);
  const body={locale:'de',expectedVersion:state.session!.employee.version,commandId:randomUUID()};
  const cases:[Record<string,string>,Record<string,unknown>|string][]=[
    [{ 'X-CSRF-Token':state.session!.csrfToken},body],
    [{Origin:'null','X-CSRF-Token':state.session!.csrfToken},body],
    [{Origin:'https://evil.example','X-CSRF-Token':state.session!.csrfToken},body],
    [{Origin:accessOrigin,'X-CSRF-Token':'forged'},body],
    [{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken},{...body,actorId:accessFixture('admin').id}],
  ];
  for(const [headers,data] of cases){const response=await page.request.post(endpoint('profile'),{headers,data});expect([400,403]).toContain(response.status());}
  const large=await page.request.post(endpoint('profile'),{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken,'Content-Type':'application/json'},data:JSON.stringify({junk:'x'.repeat(17000)})});
  expect(large.status()).toBe(413);
  expect((await page.request.get(endpoint('session'),{headers:{'X-Forwarded-Host':'evil.example'}})).status()).toBe(403);
  expect((await sessionState(page.request)).session!.employee.version).toBe(state.session!.employee.version);
});

test('login uses a cookie-bound CSRF challenge and the session stays in HttpOnly loopback cookies',async({page,context})=>{
  const state=await sessionState(page.request),credential=accessFixture();
  const missing=await page.request.post(endpoint('login'),{headers:{Origin:accessOrigin},data:{login:credential.login,password:credential.password}});
  expect(missing.status()).toBe(403);
  const wrong=await page.request.post(endpoint('login'),{headers:{Origin:accessOrigin,'X-CSRF-Token':state.loginCsrfToken},data:{login:credential.login,password:randomBytes(32).toString('base64url')}});
  expect(wrong.status()).toBe(401);expect(await wrong.json()).toEqual({ok:false,error:'INVALID_CREDENTIALS'});
  await signIn(page);
  const cookie=(await context.cookies()).find(item=>item.name==='rs-studio-session');
  expect(Boolean(cookie)).toBe(true);expect(cookie!.httpOnly).toBe(true);expect(cookie!.sameSite).toBe('Strict');expect(cookie!.secure).toBe(true);expect(cookie!.domain).toBe('127.0.0.1');expect(cookie!.path).toBe('/');
  const visible=await page.evaluate(()=>({cookie:document.cookie,local:Object.keys(localStorage),session:Object.keys(sessionStorage)}));
  expect(visible.cookie.includes('rs-studio-session')).toBe(false);expect(visible.cookie.includes('rs-studio-login-challenge')).toBe(false);
  expect(visible.local.every(key=>key==='reschuhe-studio-os.locale')).toBe(true);expect(visible.session).toEqual([]);
  const response=await page.request.get(endpoint('session'));expect(response.headers()['cache-control']).toContain('no-store');
  const result=await response.json();expect(Object.keys(result.data.session)).not.toContain('token');
  const logout=await accessCommand(page,'logout');expect(logout.status()).toBe(200);
  expect((await sessionState(page.request)).session).toBeNull();expect((await page.request.get(endpoint('employees'))).status()).toBe(401);
});

test('each role is enforced for API methods and direct record routes',async({page})=>{
  for(const name of ['reception','processing','management']){
    await signIn(page,name);
    for(const operation of ['employees','security-events']) expect((await page.request.get(endpoint(operation))).status()).toBe(403);
    const forged=await accessCommand(page,'create-employee',{login:'forged-access',displayName:'TEST denied',locale:'de',roles:['Admin'],password:randomBytes(32).toString('base64url'),commandId:randomUUID()});
    expect(forged.status()).toBe(403);
  }
  await signIn(page,'processing');
  for(const route of ['/customers','/customers/demo-customer-001','/finance','/orders/demo-order-001']){
    const response=await page.request.get(accessOrigin+route,{maxRedirects:0});await expectPageRedirect(response,'/access-denied');
  }
  await signIn(page,'reception');
  for(const route of ['/finance','/reports','/processing'])await expectPageRedirect(await page.request.get(accessOrigin+route,{maxRedirects:0}),'/access-denied');
  await signIn(page,'admin');
  expect((await page.request.get(endpoint('employees'))).status()).toBe(200);
  await expectPageRedirect(await page.request.get(accessOrigin+'/finance',{maxRedirects:0}),'/access-denied');
});

test('server commands prevent stale concurrent updates and replay creates only one temporary account',async({page})=>{
  const owner=await signIn(page),password=randomBytes(32).toString('base64url');
  const create={login:`http-${randomUUID().slice(0,12)}`,displayName:'TEST HTTP employee',locale:'de',roles:['ProcessingEmployee'],password,commandId:randomUUID()};
  const first=await accessCommand(page,'create-employee',create);expect(first.status()).toBe(201);const employee=(await first.json()).data.employee;
  expect(employee.mustChangePassword).toBe(true);
  const repeat=await accessCommand(page,'create-employee',create);expect(repeat.status()).toBe(201);expect((await repeat.json()).data.employee.id).toBe(employee.id);
  const collision=await accessCommand(page,'create-employee',{...create,password:randomBytes(32).toString('base64url')});expect(collision.status()).toBe(409);
  const state=await sessionState(page.request);const updates=await Promise.all(['A','B'].map(displayName=>page.request.post(endpoint('profile'),{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session!.csrfToken},data:{displayName:`TEST Owner ${displayName}`,locale:'de',expectedVersion:owner.employee.version,commandId:randomUUID()}})));
  expect(updates.map(response=>response.status()).sort()).toEqual([200,409]);
  const events=await page.request.get(endpoint('security-events'));expect(events.status()).toBe(200);
  const text=await events.text();expect(text.includes(password)).toBe(false);expect(text.includes('$argon2')).toBe(false);expect(text.includes('csrfToken')).toBe(false);
  const employees=await page.request.get(endpoint('employees'));const rows=(await employees.json()).data.employees;
  expect(rows.filter((item:{login:string})=>item.login===create.login)).toHaveLength(1);
});
