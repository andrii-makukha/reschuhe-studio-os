import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { AccessSession } from '../../src/staff-access/access-contract';

import { german, type Dictionary } from '../../src/localization/dictionaries/german';

/** Keep real fixture secrets out of Playwright fill-call diagnostics and screenshots. */
export async function secretInput(locator: Locator, secret: string) {
  await locator.evaluate((node, value) => {
    if (!(node instanceof HTMLInputElement)) throw new Error('Expected password input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, secret);
}
export async function loginUi(page: Page, login: string, password: string, labels: Dictionary = german) {
  // F78: where the profile tiles are on, the small link at the bottom opens the login form.
  const form = page.getByRole('heading', { name: labels.accessLoginTitle, exact: true }), tiles = page.getByRole('button', { name: labels.tilesUseLogin, exact: true });
  await expect(form.or(tiles).first()).toBeVisible();
  if (await tiles.isVisible()) await tiles.click();
  await expect(form).toBeVisible();
  await page.getByLabel(labels.accessLogin, { exact: true }).fill(login);
  await secretInput(page.getByLabel(labels.accessPassword, { exact: true }), password);
  await page.getByRole('button', { name: labels.accessSignIn, exact: true }).click();
}
export async function loginAfterLogout(page:Page, employee:string, labels:Dictionary=german) {
  await expect(page).toHaveURL(/\/login$/);
  const account=accessFixture(employee);
  await loginUi(page,account.login,account.password,labels);
  await expect(page.getByTestId('app-shell')).toBeVisible();
}

export const accessOrigin = 'http://127.0.0.1:4318';
export function accessFixture(name='owner'): {login:string;password:string;id:string} {
  const filename=process.env.RS_E2E_SECRETS_FILE;
  if(!filename) throw new Error('Run browser tests with npm run test:e2e for an isolated dataset');
  const result=JSON.parse(fs.readFileSync(filename,'utf8'))[name];
  if(!result) throw new Error('Missing isolated test fixture');
  return result;
}
export async function sessionState(request:APIRequestContext,origin=accessOrigin) {
  const response=await request.get(`${origin}/api/staff-access/session`);
  expect(response.status()).toBe(200);
  return (await response.json()).data as {setupRequired:boolean;session:AccessSession|null;loginCsrfToken:string};
}
export async function accessCommand(page:Page,operation:string,body:Record<string,unknown>={},origin=accessOrigin) {
  const state=await sessionState(page.request,origin);
  return page.request.post(`${origin}/api/staff-access/${operation}`,{
    headers:{Origin:origin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},data:body,
  });
}
export async function signIn(page:Page,name='owner',options:{navigate?:boolean;resetLocale?:boolean;origin?:string}={}) {
  const origin=options.origin??accessOrigin;
  const credential=accessFixture(name),state=await sessionState(page.request,origin);
  const response=await page.request.post(`${origin}/api/staff-access/login`,{
    headers:{Origin:origin,'X-CSRF-Token':state.loginCsrfToken},data:{login:credential.login,password:credential.password},
  });
  expect(response.status()).toBe(200);
  let session=(await response.json()).data.session as AccessSession;
  if(options.resetLocale!==false && session.employee.locale!=='de'){
    const result=await accessCommand(page,'profile',{locale:'de',expectedVersion:session.employee.version,commandId:randomUUID()},origin);
    expect(result.status()).toBe(200);session=(await result.json()).data.session;
  }
  if(options.navigate!==false) { await page.goto('/operations'); await expect(page.getByTestId('app-shell')).toBeVisible(); }
  return session;
}
