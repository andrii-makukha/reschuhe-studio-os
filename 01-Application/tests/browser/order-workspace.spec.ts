import {expect,test,type Page,type APIResponse} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {randomUUID} from 'node:crypto';
import {german} from '../../src/localization/dictionaries/german';
import {russian} from '../../src/localization/dictionaries/russian';
import type {CustomerMutationResult,CustomerAccount} from '../../src/customer-workspace/customer-contract';
import type {OrderDetail,OrderPage,OrderSummary} from '../../src/order-workspace/order-contract';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
async function post(page:Page,scope:string,operation:string,input:Record<string,unknown>={}){const state=await sessionState(page.request);return page.request.post(`${accessOrigin}/api/${scope}/${operation}`,{headers:{Origin:accessOrigin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},data:input});}
const command=(page:Page,operation:string,input:Record<string,unknown>={})=>post(page,'order-workspace',operation,input);
async function data<T>(response:APIResponse,status=200):Promise<T>{expect(response.status(),await response.text()).toBe(status);const result=await response.json();expect(result.ok).toBe(true);return result.data as T;}
async function customer(page:Page,kind:'B2C'|'B2B'='B2C'){return data<CustomerMutationResult>(await post(page,'customer-workspace',kind==='B2C'?'create-private':'create-organization',{commandId:randomUUID(),displayName:`TEST UI ${randomUUID()}`}),201);}
async function openDraft(page:Page,kind:'B2C'|'B2B'='B2C'){const c=await customer(page,kind);await page.goto(`/${kind==='B2C'?'customers':'organizations'}/${c.accountId}`);await page.getByTestId('order-create').click();await expect(page.getByTestId('order-record')).toBeVisible();return c;}
const field=(page:Page,key:string)=>page.getByTestId(`order-field-${key}`);
async function addPair(page:Page,description='TEST individual pair',extra:{group?:number;due?:string;unit?:'pair'|'piece'}={}){
 await page.getByTestId('order-item-add').click();if(extra.group){await page.getByTestId('order-item-mode').selectOption('group');await page.getByTestId('order-item-quantity').fill(String(extra.group));}if(extra.unit)await page.getByTestId('order-item-unit').selectOption(extra.unit);
 await page.getByTestId('shoe-manual').locator('summary').click();await field(page,'category').fill('TEST Shoes');await field(page,'description').fill(description);await page.getByTestId('visit-note').locator('summary').click();await field(page,'conditionNote').fill('TEST intake inspection');if(extra.due)await field(page,'dueDate').fill(extra.due);
 await expect(field(page,'category')).toHaveValue('TEST Shoes');
 await expect(field(page,'description')).toHaveValue(description);
 await page.getByTestId('order-item-save').click();await expect(page.getByTestId('order-editor')).toHaveCount(0);await expect(page.getByTestId('order-composition')).toContainText(description);
}
async function register(page:Page){await page.getByTestId('order-review').click();await expect(page.getByTestId('order-review-panel')).toBeVisible();await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-number')).toHaveText(/^RS-\d{4}-[CB]-\d{4,}$/);}
async function capture(page:Page,name:string,project:string){await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:`../05-Test-Reports/stage-06-order-${name}-${project}${process.env.RS_BROWSER_RUN?`-${process.env.RS_BROWSER_RUN}`:''}.png`,fullPage:true,animations:'disabled'});}
const orderId=(page:Page)=>new URL(page.url()).pathname.split('/').at(-1)!;

async function chooseShelves(page:Page) {
 await page.getByTestId('intake-shelf-1').waitFor();
 for (const input of await page.locator('[data-testid^="intake-shelf-"]').all()) await input.fill('P-0001');
}
test.beforeEach(async({page})=>{
 await signIn(page,'owner');
});

test('B2C UI saves draft, retains DE/RU forms, reviews two pairs, registers RS/AS and reopens actual history',async({page},info)=>{
 const c=await openDraft(page);expect(await page.getByTestId('order-number').count()).toBe(0);await expect(page.getByTestId('order-review')).toBeDisabled();
 await page.getByTestId('order-item-add').click();await page.getByTestId('shoe-manual').locator('summary').click();await field(page,'category').fill('TEST Shoes');await field(page,'description').fill('TEST B2C pair one');await page.getByTestId('visit-note').locator('summary').click();await field(page,'conditionNote').fill('TEST intake only');await field(page,'dueDate').fill('2026-12-31');
 await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();await expect(field(page,'description')).toHaveValue('TEST B2C pair one');await expect(field(page,'dueDate')).toHaveValue('2026-12-31');await page.getByTestId('order-item-save').click();await expect(page.getByTestId('order-editor')).toHaveCount(0);
 await addPair(page,'TEST B2C pair two');const id=orderId(page);await page.reload();await expect(page.getByTestId('order-composition')).toContainText('TEST B2C pair one');await expect(page.getByTestId('asset-number')).toHaveCount(0);await capture(page,'b2c-composition-ru',info.project.name);
 await register(page);await expect(page.getByTestId('asset-number')).toHaveCount(2);const rs=await page.getByTestId('order-number').innerText(),as=await page.getByTestId('asset-number').allInnerTexts();expect(new Set(as).size).toBe(2);await expect(page.getByTestId('order-item-add')).toHaveCount(0);await expect(page.getByTestId('pricing-no-draft')).toContainText(russian.pricingNotConfigured);await expect(page.getByTestId('pricing-totals')).toHaveCount(0);await capture(page,'registered-rs-as-ru',info.project.name);
 await page.getByRole('button',{name:russian.germanLanguage,exact:true}).click();await expect(page.getByTestId('order-number')).toHaveText(rs);await page.reload();await expect(page.getByTestId('order-number')).toHaveText(rs);await expect(page.getByTestId('asset-number')).toHaveText(as);
 await page.locator(`a[href^="/assets/"]`).first().click();await expect(page.getByTestId('asset-number').first()).toHaveText(as[0]!);await expect(page.getByTestId('asset-history')).toContainText(rs);
 await page.goto(`/customers/${c.accountId}`);await expect(page.getByTestId('customer-orders')).toContainText(rs);await page.getByTestId('order-row').click();await expect(page).toHaveURL(new RegExp(`/orders/${id}$`));await expect(page.getByTestId('order-number')).toHaveText(rs);
 const body=await page.locator('main').innerText();expect(body).not.toMatch(/0,00\s*€|0\s*€|22\s*\/\s*30/);
 expect(await page.evaluate(()=>({local:Object.keys(localStorage),session:Object.keys(sessionStorage)}))).toEqual({local:['reschuhe-studio-os.locale'],session:[]});
});

test('B2B explicit group30 produces no AS, keeps pair/piece totals separate and discloses commercial boundary',async({page},info)=>{
 const c=await openDraft(page,'B2B');await addPair(page,'TEST anonymous30',{group:30,due:'2027-01-10'});await addPair(page,'TEST two pieces',{group:2,unit:'piece'});
 await page.getByTestId('order-review').click();await expect(page.getByTestId('order-review-panel')).toContainText(german.orderCommercialUnset);await capture(page,'b2b-group-de',info.project.name);await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-number')).toHaveText(/^RS-\d{4}-B-\d{4,}$/);await expect(page.getByTestId('asset-number')).toHaveCount(0);
 const stored=await data<OrderDetail>(await command(page,'get-order',{id:orderId(page)}));expect(stored.customer.number).toBe(c.number);expect(stored.totals.pair).toBe(30);expect(stored.totals.piece).toBe(2);expect(stored.items.every(item=>!item.assetId)).toBe(true);
});

test('lost response after actual registration commit stays unknown and retries exact immutable command without new AS',async({page},info)=>{
 await openDraft(page);await addPair(page,'TEST unknown registration');const id=orderId(page);let calls=0;const bodies:unknown[]=[];
 await page.route('**/api/order-workspace/register-order',async route=>{calls++;bodies.push(route.request().postDataJSON());if(calls===1){const response=await route.fetch();expect(response.status()).toBe(200);await route.abort('failed');}else await route.continue();});
 await page.getByTestId('order-review').click();await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-unknown-result')).toBeVisible();await expect(page.getByTestId('order-register')).toBeDisabled();
 const committed=await data<OrderDetail>(await command(page,'get-order',{id}));expect(committed.lifecycle).toBe('Registered');expect(committed.items).toHaveLength(1);await capture(page,'unknown-de',info.project.name);
 await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();await expect(page.getByTestId('order-unknown-result')).toContainText(russian.orderUnknownTitle);await page.getByTestId('order-retry-command').click();await expect(page.getByTestId('order-number')).toHaveText(committed.number!);expect(calls).toBe(2);expect(bodies[1]).toEqual(bodies[0]);expect((await data<OrderDetail>(await command(page,'get-order',{id}))).items).toEqual(committed.items);
});

test('stale customer review blocks registration, reloads deliberate review and never shows a false commit',async({page},info)=>{
 const c=await openDraft(page);await addPair(page,'TEST conflict pair');await page.getByTestId('order-review').click();
 const live=await data<CustomerAccount>(await post(page,'customer-workspace','get',{kind:c.kind,id:c.accountId}));await data(await post(page,'customer-workspace','update-private',{commandId:randomUUID(),id:c.accountId,expectedVersion:live.version,displayName:`TEST updated before registration ${randomUUID()}`}));
 await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-conflict')).toBeVisible();await expect(page.getByTestId('order-number')).toHaveCount(0);await expect(page.getByTestId('order-registration-confirmation')).toHaveCount(0);await capture(page,'conflict-de',info.project.name);
 await page.getByTestId('order-conflict').getByRole('button',{name:german.orderReload,exact:true}).click();await expect(page.getByTestId('order-review')).toBeVisible();await register(page);await expect(page.getByTestId('asset-number')).toHaveCount(1);
});

test('existing AS picker requires physical confirmation and explains active visit without a release shortcut',async({page},info)=>{
 const c=await openDraft(page);await addPair(page,'TEST existing identity');await register(page);const as=(await page.getByTestId('asset-number').innerText()).match(/^AS-\d+/)![0];
 await page.goto(`/customers/${c.accountId}`);await page.getByTestId('order-create').click();await page.getByTestId('order-item-add').click();await page.getByTestId('order-item-mode').selectOption('existing');await page.getByTestId('asset-search').fill(as);await page.getByTestId('asset-select').click();await expect(page.getByTestId('asset-identity-confirmation')).not.toBeChecked();await expect(page.getByTestId('order-editor')).toContainText(german.assetActiveVisit);await capture(page,'existing-as-choice-de',info.project.name);
 await page.getByTestId('asset-identity-confirmation').check();await page.getByTestId('order-item-save').click();await expect(page.getByTestId('order-composition')).toContainText(as);await page.getByTestId('order-review').click();await expect(page.getByTestId('order-conflict')).toBeVisible();await expect(page.getByTestId('order-register')).toHaveCount(0);await expect(page.getByRole('button',{name:/release|освободить/i})).toHaveCount(0);
});

test('RAM edits use dirty navigation guard; Back retains same actor form and logout clears it while DB draft remains',async({page})=>{
 const c=await openDraft(page);await addPair(page,'TEST last saved');const id=orderId(page);await page.getByTestId('order-item-add').click();await page.getByTestId('shoe-manual').locator('summary').click();await field(page,'category').fill('TEST unsaved category');await field(page,'description').fill('TEST private RAM only');
 await page.getByRole('navigation',{name:german.navigationLabel,exact:true}).locator('a[href="/orders"]').click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:german.orderKeepEditing,exact:true}).click();await expect(field(page,'description')).toHaveValue('TEST private RAM only');
 await page.goBack();await expect(page.getByTestId('customer-number')).toHaveText(c.number);await expect(page.getByTestId('order-unsaved-notice')).toBeVisible();await page.getByTestId('order-unsaved-notice').getByRole('button',{name:german.orderReturnToForm,exact:true}).click();await expect(field(page,'description')).toHaveValue('TEST private RAM only');
 await page.getByRole('button',{name:german.accessSignOut,exact:true}).click();await expect(page.getByTestId('app-shell')).toHaveCount(0);await expect(page.getByText('TEST private RAM only',{exact:true})).toHaveCount(0);
 await signIn(page,'management');await page.goto(`/orders/${id}`);await expect(page.getByTestId('order-composition')).toContainText('TEST last saved');await expect(page.getByTestId('order-editor')).toHaveCount(0);await expect(page.getByText('TEST private RAM only',{exact:true})).toHaveCount(0);expect((await data<OrderDetail>(await command(page,'get-order',{id}))).items).toHaveLength(1);
});

test('late old-actor order read cannot repopulate private DOM after logout and another employee login',async({page})=>{
 const c=await openDraft(page);await addPair(page,'TEST late private order');const id=orderId(page);let release!:()=>void,reached!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;}),intercepted=new Promise<void>(resolve=>{reached=resolve;});
 await page.route('**/api/order-workspace/get-order',async route=>{const response=await route.fetch();reached();await held;try{await route.fulfill({response});}catch{/* Expected cancellation of the old actor's read. */}});
 await page.goto(`/orders/${id}`);await intercepted;await page.getByRole('button',{name:german.accessSignOut,exact:true}).click();await expect(page.getByTestId('app-shell')).toHaveCount(0);await page.waitForURL(/\/login(?:[?#]|$)/);release();await page.unroute('**/api/order-workspace/get-order');
 await signIn(page,'admin');await expect(page.getByText('TEST late private order',{exact:true})).toHaveCount(0);expect((await command(page,'get-order',{id})).status()).toBe(403);expect((await command(page,'search-orders',{accountId:c.accountId})).status()).toBe(403);
});

test('source customer search, selected row and order search state survive round-trip without URL PII',async({page})=>{
 const c=await customer(page);await page.goto('/customers');await page.getByTestId('customer-search').fill(c.number);await page.locator(`a[href="/customers/${c.accountId}"]`).click();await page.getByTestId('order-create').click();await addPair(page,'TEST context visit');await register(page);const rs=await page.getByTestId('order-number').innerText();
 await page.getByRole('link',{name:new RegExp(`${german.backToCustomer}:`)}).click();await expect(page.getByTestId('customer-number')).toHaveText(c.number);await page.getByRole('link',{name:new RegExp(german.backToList)}).click();await expect(page.getByTestId('customer-search')).toHaveValue(c.number);
 await page.goto('/orders');await page.getByTestId('order-search').fill(rs);await page.getByTestId('order-row').click();await page.getByRole('link',{name:new RegExp(german.backToList)}).click();await expect(page.getByTestId('order-search')).toHaveValue(rs);expect(new URL(page.url()).search).toBe('');
});

test('new order UI supports keyboard, short window, reduced motion, text200 and automatic accessibility checks',async({page},info)=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:1100,height:620});await openDraft(page);await page.getByTestId('order-item-add').focus();await page.keyboard.press('Enter');await expect(page.getByTestId('order-editor')).toBeVisible();await page.getByTestId('shoe-manual').locator('summary').click();await field(page,'category').fill('TEST keyboard');await field(page,'description').fill('TEST accessible');
 expect((await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze()).violations).toEqual([]);
 await page.addStyleTag({content:'html { font-size: 200% !important; }'});await expect(field(page,'description')).toBeVisible();await page.getByTestId('order-item-save').click();await expect(page.getByTestId('order-editor')).toHaveCount(0);await expect(page.getByTestId('order-review')).toBeEnabled();
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);expect(overflow).toBe(false);await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();await expect(page.getByTestId('order-composition')).toContainText('TEST accessible');await capture(page,'short-text200-reduced-ru',info.project.name);
});

test('DEMO order views do not mutate persistent drafts or expose them as demonstration history',async({page})=>{
 const c=await openDraft(page);await addPair(page,'TEST persistent before DEMO');const id=orderId(page),before=await data<OrderDetail>(await command(page,'get-order',{id}));const writes:string[]=[];page.on('request',request=>{const p=new URL(request.url()).pathname;if(request.method()==='POST'&&p.startsWith('/api/order-workspace/')&&!['search-orders','get-order','review-order','search-assets','get-asset','asset-history'].includes(p.split('/').at(-1)!))writes.push(p);});
 await page.goto('/orders');await page.getByRole('button',{name:german.demoEnable,exact:true}).click();await expect(page.getByTestId('demo-banner')).toBeVisible();await expect(page.getByText('TEST persistent before DEMO',{exact:true})).toHaveCount(0);await expect(page.locator(`a[href="/orders/${id}"]`)).toHaveCount(0);expect(writes).toEqual([]);await page.getByRole('button',{name:german.demoDisable,exact:true}).click();expect(await data<OrderDetail>(await command(page,'get-order',{id}))).toEqual(before);
 const history=await data<OrderPage<OrderSummary>>(await command(page,'search-orders',{accountId:c.accountId,kind:c.kind}));expect(history.items.map(o=>o.id)).toEqual([id]);
});

test('unknown registration remains recoverable after internal navigation without restoring a local review panel',async({page})=>{
 await openDraft(page);await addPair(page,'TEST unknown navigation');const id=orderId(page),bodies:unknown[]=[];
 await page.route('**/api/order-workspace/register-order',async route=>{bodies.push(route.request().postDataJSON());if(bodies.length===1){const response=await route.fetch();expect(response.status()).toBe(200);await route.abort('failed');}else await route.continue();});
 await page.getByTestId('order-review').click();await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-unknown-result')).toBeVisible();
 await page.getByRole('navigation',{name:german.navigationLabel,exact:true}).locator('a[href="/orders"]').click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await dialog.getByRole('button').last().click();
 await expect(page.getByTestId('order-search')).toBeVisible();await expect(page.getByTestId('order-unsaved-notice')).toBeVisible();await page.getByTestId('order-unsaved-notice').getByRole('button',{name:german.orderReturnToForm,exact:true}).click();await expect(page).toHaveURL(new RegExp(`/orders/${id}$`));
 await expect(page.getByTestId('order-unknown-result')).toBeVisible();await page.getByTestId('order-retry-command').click();await expect(page.getByTestId('order-unknown-result')).toHaveCount(0);expect(bodies).toHaveLength(2);expect(bodies[1]).toEqual(bodies[0]);await expect(page.getByTestId('asset-number')).toHaveCount(1);
});

test('held review locks the saved composition until response so RAM edits cannot be hidden by confirmation',async({page})=>{
 await openDraft(page);await addPair(page,'TEST held review');let release!:()=>void,reached!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;}),intercepted=new Promise<void>(resolve=>{reached=resolve;});
 await page.route('**/api/order-workspace/review-order',async route=>{const response=await route.fetch();reached();await held;await route.fulfill({response});});
 await page.getByTestId('order-review').click();await intercepted;await expect(page.getByTestId('order-item-add')).toBeDisabled();await expect(page.getByTestId('order-edit-metadata')).toBeDisabled();await expect(page.getByTestId('order-item-edit')).toBeDisabled();await expect(page.getByTestId('order-item-remove')).toBeDisabled();release();await expect(page.getByTestId('order-review-panel')).toBeVisible();await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-number')).toHaveText(/^RS-/);await expect(page.getByTestId('order-editor')).toHaveCount(0);
});

test('B2B metadata selects only related contact and unit, saves notes and seals selected snapshots at registration',async({page})=>{
 const c=await openDraft(page,'B2B');const id=orderId(page);
 const unit=await data<CustomerMutationResult>(await post(page,'customer-workspace','create-unit',{commandId:randomUUID(),organizationId:c.accountId,expectedAccountVersion:1,name:'TEST selected department'}),201);
 const contact=await data<CustomerMutationResult>(await post(page,'customer-workspace','create-contact',{commandId:randomUUID(),organizationId:c.accountId,expectedAccountVersion:unit.accountVersion,displayName:'TEST selected contact',unitId:unit.entityId,isPrimary:false}),201);
 await page.getByTestId('order-edit-metadata').click();await page.getByTestId('order-contact').selectOption(contact.entityId);await page.getByTestId('organization-unit-selection').selectOption(unit.entityId);await field(page,'notes').fill('TEST visit notes only');await expect(page.getByTestId('order-editor')).toContainText(german.orderContactScope);await page.getByTestId('order-save').click();await expect(page.getByTestId('order-editor')).toHaveCount(0);
 await page.reload();const stored=await data<OrderDetail>(await command(page,'get-order',{id}));expect(stored.contactId).toBe(contact.entityId);expect(stored.unitId).toBe(unit.entityId);expect(stored.notes).toBe('TEST visit notes only');
 await addPair(page,'TEST department group',{group:3});await page.getByTestId('order-review').click();await expect(page.getByTestId('order-review-panel')).toContainText('TEST selected department');await expect(page.getByTestId('order-review-panel')).toContainText('TEST selected contact');await chooseShelves(page);await page.getByTestId('order-register').click();await expect(page.getByTestId('order-number')).toHaveText(/^RS-\d{4}-B-/);const registered=await data<OrderDetail>(await command(page,'get-order',{id}));expect(registered.contactSnapshot?.id).toBe(contact.entityId);expect(registered.unitSnapshot?.id).toBe(unit.entityId);
});
