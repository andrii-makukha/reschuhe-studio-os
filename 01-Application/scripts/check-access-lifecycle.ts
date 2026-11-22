import { reviewedShelves } from '../tests/support/intake-shelves';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium, webkit, expect } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { german } from '../src/localization/dictionaries/german';
import { russian } from '../src/localization/dictionaries/russian';
import type { AccessSession } from '../src/staff-access/access-contract';
import type {
  CustomerAccount, CustomerApiResponse, CustomerHistoryEvent, CustomerMutationResult,
  CustomerPage, OrganizationChildResult, OrganizationContact, OrganizationalUnit,
} from '../src/customer-workspace/customer-contract';
import type { OrderPricing, PricingMutationResult, PricingReview } from '../src/service-pricing/pricing-contract';
import type { OrderMutationResult, OrderDetail, OrderReview, OrderPage, AssetVisit } from '../src/order-workspace/order-contract';
import { createAccessTestRoot } from '../tests/support/access-test-root';
import { createStaffAccess } from '../src/server/staff-access/staff-access-service';

const browserRun = process.env.RS_BROWSER_RUN;
if (browserRun && !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(browserRun)) throw new Error('Invalid lifecycle evidence run label');
const evidenceSuffix = browserRun ? `-${browserRun}` : '';
const fixture = createAccessTestRoot(), origin = 'http://127.0.0.1:4320';
const service = createStaffAccess(fixture.settings, { runtimeInstanceId: randomUUID() });
const password = randomBytes(32).toString('base64url');
const credentials = { login: `lifecycle-${randomUUID().slice(0, 12)}`, displayName: 'TEST lifecycle owner', locale: 'ru' as const, roles: ['Admin', 'Management'] as const, password };
let expectedOwnerId: string | undefined;
let owned: ReturnType<typeof spawn> | undefined;
let stopped: Promise<unknown> | undefined;
async function stop() {
  if (owned && owned.exitCode === null && owned.signalCode === null) {
    owned.kill('SIGTERM');
    await Promise.race([stopped, delay(10_000).then(() => { throw new Error('Owned access test server did not stop'); })]);
  }
  owned = undefined;
}
async function requireFreeTestPort() {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', () => reject(new Error('Lifecycle test port is occupied; no existing process was stopped')));
    probe.listen(4320, '127.0.0.1', () => probe.close(error => error ? reject(error) : resolve()));
  });
}
async function start() {
  await requireFreeTestPort();
  owned = spawn(process.execPath, ['scripts/local-server.mjs', 'start', '--port', '4320'], {
    cwd: fixture.settings.applicationRoot, stdio: ['ignore', 'ignore', 'ignore'],
    env: { ...process.env, RS_DATA_ROOT: fixture.root, NEXT_TELEMETRY_DISABLED: '1' },
  });
  const child = owned;
  stopped = new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Owned access test server exited before readiness');
    try {
      const response = await fetch(`${origin}/api/staff-access/session`, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200) return;
    } catch { /* Bounded readiness of the child created above; no external server is stopped. */ }
    await delay(150);
  }
  throw new Error('Access test readiness timeout');
}
const cookie = (response: Response, name: string) => response.headers.getSetCookie().find(value => value.startsWith(`${name}=`))?.split(';')[0] ?? '';
async function currentSession(authenticatedCookie: string) {
  const response = await fetch(`${origin}/api/staff-access/session`, { headers: { Cookie: authenticatedCookie } });
  assert.equal(response.status, 200, 'Session read must succeed');
  return (await response.json()).data.session as AccessSession | null;
}
async function login() {
  const challenge = await fetch(`${origin}/api/staff-access/session`), state = await challenge.json();
  const response = await fetch(`${origin}/api/staff-access/login`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie(challenge, 'rs-studio-login-challenge'), 'X-CSRF-Token': state.data.loginCsrfToken },
    body: JSON.stringify({ login: credentials.login, password }),
  });
  assert.equal(response.status, 200, 'Synthetic lifecycle login must succeed');
  const body = await response.json();
  assert.equal(body.data.session.employee.locale, 'ru');
  assert.equal(body.data.session.employee.id, expectedOwnerId, 'The child must authenticate the owner of this isolated fixture');
  const value = cookie(response, 'rs-studio-session');
  assert.ok(value.length > 0, 'An HttpOnly authentication cookie must be issued');
  return value;
}
async function customerCommand<T>(authenticatedCookie: string, operation: string, input: Record<string, unknown>, expectedStatus = 200, scope = 'customer-workspace'): Promise<T> {
  const session = await currentSession(authenticatedCookie);
  assert.ok(session, 'Customer command requires a current synthetic session');
  const response = await fetch(`${origin}/api/${scope}/${operation}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: authenticatedCookie, 'X-CSRF-Token': session.csrfToken },
    body: JSON.stringify(input),
  });
  assert.equal(response.status, expectedStatus, `Customer ${operation} must complete over actual HTTP`);
  assert.ok(response.headers.get('cache-control')?.includes('no-store'), 'Customer response must disable storage caching');
  const body = await response.json() as CustomerApiResponse<T>;
  assert.equal(body.ok, true, `Customer ${operation} must return a confirmed result`);
  if (!body.ok) throw new Error('Customer lifecycle command did not complete');
  return body.data;
}
async function checkUnavailableUi(reason: 'missing' | 'corrupt') {
  for (const [name, type] of [['chromium', chromium], ['webkit', webkit]] as const) {
    const browser = await type.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(`${origin}/login`);
      await expect(page.getByRole('heading', { name: german.accessUnavailableTitle, exact: true })).toBeVisible();
      await expect(page.getByTestId('app-shell')).toHaveCount(0);
      await expect(page.getByRole('main').getByText(reason === 'missing' ? german.accessStorageUnavailable : german.accessSchemaIncompatible, { exact: true })).toBeVisible();
      await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-storage-${reason}-${name}-de${evidenceSuffix}.png`, fullPage: true, animations: 'disabled' });
      await page.getByRole('button', { name: german.russianLanguage, exact: true }).click();
      await expect(page.getByRole('heading', { name: russian.accessUnavailableTitle, exact: true })).toBeVisible();
      await expect(page.getByRole('main').getByText(reason === 'missing' ? russian.accessStorageUnavailable : russian.accessSchemaIncompatible, { exact: true })).toBeVisible();
      await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-storage-${reason}-${name}-ru${evidenceSuffix}.png`, fullPage: true, animations: 'disabled' });
      console.log(`PASS ${name}: ${reason} database shows safe DE/RU unavailable UI; workspace stays closed`);
    } finally { await browser.close(); }
  }
}

try {
  await start();
  let response = await fetch(`${origin}/api/staff-access/session`), body = await response.json();
  assert.equal(body.data.setupRequired, true); assert.equal(body.data.session, null);
  console.log('PASS explicit-only setup: migrated test dataset has no administrator and no implicit GET/bootstrap');
  const owner = await service.bootstrapAdministrator(credentials); expectedOwnerId = owner.id;
  const authenticatedCookie = await login(), initialSession = await currentSession(authenticatedCookie);
  assert.ok(initialSession);
  const empty = await customerCommand<CustomerPage<CustomerAccount>>(authenticatedCookie, 'search', { kind: 'B2C', query: '', status: 'all' });
  assert.equal(empty.items.length, 0, 'Customer workspace must not seed records');
  const marker = randomUUID().slice(0, 12), originalName = `TEST Müller Локальный клиент ${marker}`, changedName = `${originalName} · обновлено`;
  const person = await customerCommand<CustomerMutationResult>(authenticatedCookie, 'create-private', {
    displayName: originalName, firstName: 'TEST', email: `person-${marker}@example.invalid`, commandId: randomUUID(),
  }, 201);
  const organization = await customerCommand<CustomerMutationResult>(authenticatedCookie, 'create-organization', {
    displayName: `TEST restart organization ${marker}`, legalName: `TEST legal organization ${marker}`, commandId: randomUUID(),
  }, 201);
  assert.equal(person.number, 'K-000001'); assert.equal(organization.number, 'ORG-000001');
  const unit = await customerCommand<CustomerMutationResult>(authenticatedCookie, 'create-unit', {
    organizationId: organization.accountId, name: 'TEST restart department', parentId: null,
    expectedAccountVersion: organization.accountVersion, commandId: randomUUID(),
  }, 201);
  const contact = await customerCommand<CustomerMutationResult>(authenticatedCookie, 'create-contact', {
    organizationId: organization.accountId, displayName: 'TEST restart contact', unitId: unit.entityId,
    email: `contact-${marker}@example.invalid`, roleLabel: 'TEST liaison', isPrimary: true,
    expectedAccountVersion: unit.accountVersion, commandId: randomUUID(),
  }, 201);
  const edited = await customerCommand<CustomerMutationResult>(authenticatedCookie, 'update-private', {
    id: person.accountId, displayName: changedName, expectedVersion: person.version, commandId: randomUUID(),
  });
  const orderCommand = <T,>(cookie: string, operation: string, input: Record<string, unknown>, status = 200) => customerCommand<T>(cookie, operation, input, status, 'order-workspace');
  const savedDraft = await orderCommand<OrderMutationResult>(authenticatedCookie, 'create-draft', {commandId:randomUUID(),accountId:person.accountId,kind:'B2C'},201);
  const savedComposition = await orderCommand<OrderMutationResult>(authenticatedCookie, 'add-item', {commandId:randomUUID(),id:savedDraft.orderId,expectedVersion:savedDraft.version,mode:'new',unit:'pair',quantity:1,category:'TEST shoes',description:'TEST saved draft after restart',dueDate:'2027-01-03'});
  const visit = await orderCommand<OrderMutationResult>(authenticatedCookie, 'create-draft', {commandId:randomUUID(),accountId:person.accountId,kind:'B2C'},201);
  await orderCommand<OrderMutationResult>(authenticatedCookie, 'add-item', {commandId:randomUUID(),id:visit.orderId,expectedVersion:visit.version,mode:'new',unit:'pair',quantity:1,category:'TEST shoes',description:'TEST registered after restart',conditionNote:'TEST original intake'});
  const review = await orderCommand<OrderReview>(authenticatedCookie,'review-order',{id:visit.orderId});
  await customerCommand(authenticatedCookie,'actions',{action:'pickup-new-location',name:'TEST intake',commandId:randomUUID()},200,'processing');
  const registerCommand = {intakeShelves:reviewedShelves(review),commandId:randomUUID(),id:visit.orderId,expectedVersion:review.versions.order,expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest};
  const registered = await orderCommand<OrderMutationResult>(authenticatedCookie,'register-order',registerCommand);
  const pricingCommand = <T,>(cookie: string, operation: string, input: Record<string, unknown>, status = 200) => customerCommand<T>(cookie, operation, input, status, 'service-pricing');
  const intakeBeforePricing = await orderCommand<OrderDetail>(authenticatedCookie,'get-order',{id:visit.orderId});
  const testService = await pricingCommand<PricingMutationResult>(authenticatedCookie,'create-service',{commandId:randomUUID(),code:'TEST_RESTART_SERVICE',nameDe:'TEST restart care',nameRu:'TEST уход после перезапуска',direction:'care',units:['pair'],categories:[],status:'active'},201);
  const testTax = await pricingCommand<PricingMutationResult>(authenticatedCookie,'save-tax-configuration',{commandId:randomUUID(),code:'TEST_RESTART_TAX',expectedVersion:0,label:'TEST calculation',mode:'vat',rate:'19',reason:'TEST synthetic engineering fixture only',active:true});
  const testPrice = await pricingCommand<PricingMutationResult>(authenticatedCookie,'publish-price',{commandId:randomUUID(),serviceId:testService.entityId,expectedVersion:0,kind:'B2C',unit:'pair',amount:'19,99',basis:'GROSS',taxConfigurationId:testTax.entityId,sourceNote:'TEST synthetic price',active:true});
  const terms = await pricingCommand<PricingMutationResult>(authenticatedCookie,'create-commercial-draft',{commandId:randomUUID(),orderId:visit.orderId,expectedOrderVersion:intakeBeforePricing.version},201);
  await pricingCommand<PricingMutationResult>(authenticatedCookie,'add-line',{commandId:randomUUID(),orderId:visit.orderId,expectedVersion:terms.version,orderItemId:intakeBeforePricing.items[0]!.id,serviceId:testService.entityId,priceVersionId:testPrice.entityId});
  const termsReview = await pricingCommand<PricingReview>(authenticatedCookie,'review-pricing',{orderId:visit.orderId});
  const acceptCommand = {commandId:randomUUID(),orderId:visit.orderId,expectedVersion:termsReview.draftVersion,expectedOrderVersion:termsReview.orderVersion,reviewDigest:termsReview.reviewDigest,agreementMethod:'phone',agreementParty:'TEST external customer',agreementBasis:'TEST statement entered by employee',agreementConfirmed:true};
  const acceptedTerms = await pricingCommand<PricingMutationResult>(authenticatedCookie,'accept-pricing',acceptCommand);
  const acceptedBeforeRestart = await pricingCommand<OrderPricing>(authenticatedCookie,'get-pricing',{orderId:visit.orderId});
  assert.equal(acceptedBeforeRestart.order.lifecycle,'Accepted');assert.deepEqual(acceptedBeforeRestart.order.items,intakeBeforePricing.items);assert.equal(acceptedBeforeRestart.calculation?.grossCents,1999);
  const anotherDraft = await orderCommand<OrderMutationResult>(authenticatedCookie,'create-draft',{commandId:randomUUID(),accountId:person.accountId,kind:'B2C'},201);
  await orderCommand<OrderMutationResult>(authenticatedCookie,'add-item',{commandId:randomUUID(),id:anotherDraft.orderId,expectedVersion:anotherDraft.version,mode:'new',unit:'pair',quantity:1,category:'TEST shoes',description:'TEST saved commercial draft',conditionNote:'TEST intake inspection'});
  const anotherReview = await orderCommand<OrderReview>(authenticatedCookie,'review-order',{id:anotherDraft.orderId});
  await orderCommand<OrderMutationResult>(authenticatedCookie,'register-order',{commandId:randomUUID(),id:anotherDraft.orderId,expectedVersion:anotherReview.versions.order,expectedCustomerVersion:anotherReview.versions.customer,reviewDigest:anotherReview.reviewDigest,intakeShelves:reviewedShelves(anotherReview)});
  const otherOrder = await orderCommand<OrderDetail>(authenticatedCookie,'get-order',{id:anotherDraft.orderId});
  const savedTerms = await pricingCommand<PricingMutationResult>(authenticatedCookie,'create-commercial-draft',{commandId:randomUUID(),orderId:otherOrder.id,expectedOrderVersion:otherOrder.version},201);
  await pricingCommand<PricingMutationResult>(authenticatedCookie,'add-line',{commandId:randomUUID(),orderId:otherOrder.id,expectedVersion:savedTerms.version,orderItemId:otherOrder.items[0]!.id,serviceId:testService.entityId,priceVersionId:testPrice.entityId});
  const draftTermsBeforeRestart = await pricingCommand<OrderPricing>(authenticatedCookie,'get-pricing',{orderId:otherOrder.id});
  const beforeRestart = await orderCommand<OrderDetail>(authenticatedCookie,'get-order',{id:visit.orderId});
  await stop(); await start();
  response = await fetch(`${origin}/api/staff-access/session`, { headers: { Cookie: authenticatedCookie } }); body = await response.json();
  assert.equal(body.data.session, null);
  assert.equal(response.headers.getSetCookie().some(value => value.startsWith('rs-studio-session=')), false);
  response = await fetch(`${origin}/api/customer-workspace/get`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: authenticatedCookie, 'X-CSRF-Token': initialSession.csrfToken },
    body: JSON.stringify({ kind: 'B2C', id: person.accountId }),
  });
  assert.equal(response.status, 401, 'A pre-restart session must not read persistent customers');
  const freshCookie = await login();
  const acceptedAfterRestart = await pricingCommand<OrderPricing>(freshCookie,'get-pricing',{orderId:visit.orderId});
  assert.deepEqual(acceptedAfterRestart,acceptedBeforeRestart);
  const termsAfterRestart = await pricingCommand<OrderPricing>(freshCookie,'get-pricing',{orderId:otherOrder.id});
  assert.deepEqual(termsAfterRestart,draftTermsBeforeRestart);assert.equal(termsAfterRestart.order.lifecycle,'Registered');assert.equal(termsAfterRestart.acceptance,null);
  const acceptReplay = await pricingCommand<PricingMutationResult>(freshCookie,'accept-pricing',acceptCommand);assert.deepEqual(acceptReplay,{...acceptedTerms,replayed:true});
  console.log('PASS actual process restart: saved commercial draft, exact money/price/tax versions and immutable Accepted snapshot survive; employee-recorded fact and original RS/AS preserved');

  const afterDraft = await orderCommand<OrderDetail>(freshCookie,'get-order',{id:savedDraft.orderId});
  assert.equal(afterDraft.version,savedComposition.version);assert.equal(afterDraft.lifecycle,'Draft');assert.equal(afterDraft.number,null);assert.equal(afterDraft.items[0]?.dueDate,'2027-01-03');assert.equal(afterDraft.items[0]?.assetId,null);
  const afterRegistered = await orderCommand<OrderDetail>(freshCookie,'get-order',{id:visit.orderId});
  assert.deepEqual(afterRegistered,beforeRestart);assert.equal(afterRegistered.number,registered.number);
  const replay = await orderCommand<OrderMutationResult>(freshCookie,'register-order',registerCommand);assert.deepEqual(replay,{...registered,replayed:true});
  const assetId=afterRegistered.items[0]!.assetId;assert.ok(assetId);
  const visits=await orderCommand<OrderPage<AssetVisit>>(freshCookie,'asset-history',{id:assetId,accountId:person.accountId,kind:'B2C'});
  assert.equal(visits.items.length,1);assert.equal(visits.items[0]?.orderNumber,registered.number);assert.equal(visits.items[0]?.item.conditionNote,'TEST original intake');
  console.log('PASS actual process restart: saved draft/composition/calendar date, registered RS/AS/snapshots/history and exact replay persist; old session revoked');

  const savedPerson = await customerCommand<CustomerAccount>(freshCookie, 'get', { kind: 'B2C', id: person.accountId });
  const savedOrganization = await customerCommand<CustomerAccount>(freshCookie, 'get', { kind: 'B2B', id: organization.accountId });
  const savedUnit = await customerCommand<OrganizationChildResult<OrganizationalUnit>>(freshCookie, 'unit', { organizationId: organization.accountId, id: unit.entityId });
  const savedContact = await customerCommand<OrganizationChildResult<OrganizationContact>>(freshCookie, 'contact', { organizationId: organization.accountId, id: contact.entityId });
  assert.equal(savedPerson.number, person.number); assert.equal(savedPerson.version, edited.version);
  assert.equal(savedPerson.displayName === changedName, true, 'Unicode customer changes must survive actual restart');
  assert.equal(savedOrganization.number, organization.number); assert.equal(savedOrganization.kind, 'B2B');
  assert.equal(savedOrganization.kind === 'B2B' && savedOrganization.primaryContactId === contact.entityId, true);
  assert.equal(savedUnit.item.id, unit.entityId); assert.equal(savedUnit.item.parentId, null); assert.equal(savedUnit.item.effectiveActive, true);
  assert.equal(savedContact.item.id, contact.entityId); assert.equal(savedContact.item.unitId, unit.entityId); assert.equal(savedContact.item.isPrimary, true);
  assert.equal(savedContact.item.email === `contact-${marker}@example.invalid`, true, 'Original contact representation must survive actual restart');
  const history = await customerCommand<CustomerPage<CustomerHistoryEvent>>(freshCookie, 'history', { kind: 'B2B', accountId: organization.accountId });
  assert.equal(history.items.some(event => event.entityType === 'unit' && event.entityId === unit.entityId), true);
  assert.equal(history.items.some(event => event.entityType === 'contact' && event.entityId === contact.entityId), true);
  for (const kind of ['B2C', 'B2B']) {
    assert.equal(fs.readdirSync(path.join(fixture.root, 'Customers', kind)).filter(name => name !== '.DS_Store').length, 0, 'Customer commands must not create physical customer/order folders');
  }
  console.log('PASS actual owned server restart: old session revoked; fresh login preserves staff RU, B2C edit, B2B primary contact, department, numbers and audit links');
  const saved = `${fixture.settings.databasePath}.saved`; fs.renameSync(fixture.settings.databasePath, saved);
  try {
    response = await fetch(`${origin}/api/staff-access/session`); assert.equal(response.status, 503); assert.equal(fs.existsSync(fixture.settings.databasePath), false);
    await checkUnavailableUi('missing'); assert.equal(fs.existsSync(fixture.settings.databasePath), false);
  } finally { fs.renameSync(saved, fixture.settings.databasePath); }
  fs.renameSync(fixture.settings.databasePath, saved); fs.writeFileSync(fixture.settings.databasePath, 'corrupt-test', { mode: 0o600, flag: 'wx' });
  try {
    response = await fetch(`${origin}/api/staff-access/session`); assert.equal(response.status, 503); assert.equal(fs.readFileSync(fixture.settings.databasePath, 'utf8'), 'corrupt-test');
    await checkUnavailableUi('corrupt'); assert.equal(fs.readFileSync(fixture.settings.databasePath, 'utf8'), 'corrupt-test');
  } finally { fs.unlinkSync(fixture.settings.databasePath); fs.renameSync(saved, fixture.settings.databasePath); }
  console.log('PASS missing and corrupt database fail closed through actual HTTP without creating or repairing a database');
} finally { await stop(); fixture.cleanup(); }
