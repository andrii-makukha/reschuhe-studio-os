import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import { accessFixture, loginAfterLogout, signIn } from '../support/access-browser';
import { customerCommand, customerFixture, matchingCustomers, storedCustomer } from '../support/customer-browser';

// A name-only lookup must not also match the digits of another fixture's phone number.
function unique(label:string) {
  const suffix=randomUUID().slice(0,8).replace(/[0-9]/g,digit=>String.fromCharCode(103+Number(digit)));
  return `TEST ${label} ${suffix}`;
}
const field=(page:Page,name:string)=>page.getByTestId(`customer-field-${name}`);
const shot=(name:string,project:string)=>`../05-Test-Reports/stage-06-customer-${name}-${project}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`;
async function capture(page:Page,name:string,project:string){await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:shot(name,project),fullPage:true,animations:'disabled'});}
async function newCustomer(page:Page,kind:'B2C'|'B2B'='B2C'){
  await page.goto(kind==='B2C'?'/customers':'/organizations');
  await page.getByTestId('customer-create').click();
  // T-004: the panel puts the focus into the first field as it opens; a fill waits for that.
  await expect(field(page,'displayName')).toBeFocused();
}
/** Fill and check at once, so a lost input fails here and not at a later step. */
async function put(page:Page,name:string,value:string){await field(page,name).fill(value);await expect(field(page,name)).toHaveValue(value);}
async function save(page:Page){await page.getByTestId('customer-save').click();}

test.beforeEach(async({page})=>{await signIn(page);});

test('persistent B2C flow keeps DE/RU input, commits optional fields and survives reload and edit',async({page},info)=>{
  const name=unique('Müller Ёлка'),phone='+49 (030) 555-0123';
  await newCustomer(page);await put(page,'displayName',name);await put(page,'phone',phone);
  await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();
  await expect(field(page,'displayName')).toHaveValue(name);await expect(field(page,'phone')).toHaveValue(phone);
  await capture(page,'b2c-form-ru',info.project.name);
  await save(page);await expect(page.getByTestId('customer-record')).toBeVisible();await expect(page.getByTestId('customer-number')).toHaveText(/^K-\d{6,}$/);
  await expect(page.getByRole('heading',{level:1,name,exact:true})).toBeVisible();await expect(page.getByTestId('customer-orders-empty')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');expect(page.url()).not.toContain(encodeURIComponent(name));
  const number=await page.getByTestId('customer-number').innerText();await page.reload();await expect(page.getByTestId('customer-number')).toHaveText(number);await expect(page.getByTestId('customer-record')).toContainText(phone);
  await page.getByRole('button',{name:russian.germanLanguage,exact:true}).click();
  // A user can focus the phone field before the entry animation's first frame.
  await page.evaluate(()=>{
    const observer=new MutationObserver(()=>{
      const phone=document.querySelector<HTMLInputElement>('[data-testid="customer-field-phone"]');
      if(phone){observer.disconnect();phone.focus();}
    });
    observer.observe(document.body,{childList:true,subtree:true});
  });
  await page.getByRole('button',{name:german.customerEditRecord,exact:true}).click();
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await expect(field(page,'phone')).toBeFocused();
  await put(page,'phone','+49 (030) 555-0999');await save(page);
  await expect(page.getByTestId('customer-record')).toContainText('+49 (030) 555-0999');await expect(page.getByTestId('customer-number')).toHaveText(number);
  await capture(page,'b2c-card-de',info.project.name);
  const storage=await page.evaluate(()=>({local:Object.keys(localStorage),session:Object.keys(sessionStorage),text:JSON.stringify(localStorage)}));expect(storage.local.every(key=>key==='reschuhe-studio-os.locale')).toBe(true);expect(storage.session).toEqual([]);expect(storage.text).not.toContain(name);
  expect(await page.locator('a[href^="/orders/demo-"]').count()).toBe(0);
});

test('B2B creates a small organization, unit and explicitly designated contact without requiring them in advance',async({page},info)=>{
  const name=unique('Organisation'),unit=unique('Atelier'),contact=unique('Kontakt');
  await newCustomer(page,'B2B');await put(page,'displayName',name);await save(page);await expect(page.getByTestId('customer-number')).toHaveText(/^ORG-\d{6,}$/);
  await expect(page.getByTestId('organization-contacts')).toContainText(german.customerContactsEmpty);
  await page.getByTestId('organization-add-unit').click();await put(page,'name',unit);await save(page);await expect(page.getByTestId('organization-units')).toContainText(unit);
  await page.getByTestId('organization-add-contact').click();await put(page,'displayName',contact);
  await expect(page.getByTestId('organization-unit-selection').locator('option',{hasText:unit})).toHaveCount(1);await page.getByTestId('organization-unit-selection').selectOption({label:unit});
  await page.getByLabel(german.customerPrimaryContact,{exact:true}).check();await save(page);await expect(page.getByTestId('organization-contacts')).toContainText(contact);await expect(page.getByTestId('organization-contacts')).toContainText(german.customerPrimaryBadge);
  await page.reload();await expect(page.getByTestId('organization-units')).toContainText(unit);await expect(page.getByTestId('organization-contacts')).toContainText(contact);
  await capture(page,'b2b-unit-de',info.project.name);
  await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();await expect(page.getByTestId('organization-contacts')).toContainText(russian.customerPrimaryBadge);
  await capture(page,'b2b-unit-ru',info.project.name);
});

test('duplicate review opens the existing card without creating, and separate create needs an explicit decision',async({page})=>{
  const name=unique('Duplicate');const existing=await customerFixture(page,'B2C',name);
  await newCustomer(page);await put(page,'displayName',name);await save(page);await expect(page.getByTestId('customer-duplicate-review')).toBeVisible();
  await page.getByRole('button',{name:german.customerUseExisting,exact:true}).first().click();
  await expect(page).toHaveURL(new RegExp(`/customers/${existing.accountId}$`));expect((await matchingCustomers(page,'B2C',name)).items).toHaveLength(1);
  await newCustomer(page);await put(page,'displayName',name);await save(page);await expect(page.getByTestId('customer-duplicate-review')).toBeVisible();
  await page.getByTestId('customer-create-separate').click();await expect(page.getByTestId('customer-record')).toBeVisible();expect((await matchingCustomers(page,'B2C',name)).items).toHaveLength(2);
});

test('a stale edit preserves input and shows a real version conflict without overwriting another employee',async({page},info)=>{
  const initial=await customerFixture(page,'B2C',unique('Conflict'));await page.goto(`/customers/${initial.accountId}`);await expect(page.getByTestId('customer-record')).toBeVisible();
  await page.getByRole('button',{name:german.customerEditRecord,exact:true}).click();const unsaved=unique('Local draft');await put(page,'displayName',unsaved);
  const serverName=unique('Other employee');const changed=await customerCommand(page,'update-private',{commandId:randomUUID(),id:initial.accountId,expectedVersion:1,displayName:serverName});expect(changed.status()).toBe(200);
  await save(page);await expect(page.getByTestId('customer-conflict')).toBeVisible();await expect(field(page,'displayName')).toHaveValue(unsaved);expect((await storedCustomer(page,initial)).displayName).toBe(serverName);
  await capture(page,'version-conflict-de',info.project.name);
  await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();await expect(page.getByTestId('customer-conflict')).toContainText(russian.customerConflictTitle);await expect(field(page,'displayName')).toHaveValue(unsaved);
  await capture(page,'version-conflict-ru',info.project.name);
  // Release the deliberate dirty draft before this isolated page closes.
  await page.getByRole('button',{name:russian.customerLoadLatest,exact:true}).click();await expect(field(page,'displayName')).toHaveValue(serverName);await expect(page.getByRole('heading',{level:1,name:serverName,exact:true})).toBeVisible();
});

test('a response lost after actual commit stays uncertain and retries the same immutable command once',async({page})=>{
  const name=unique('Lost response'),requests:unknown[]=[];let first=true;
  await page.route('**/api/customer-workspace/create-private',async route=>{
    requests.push(route.request().postDataJSON());
    if(first){first=false;const committed=await route.fetch();expect(committed.status()).toBe(201);await route.abort('failed');}else await route.continue();
  });
  await newCustomer(page);await put(page,'displayName',name);await save(page);
  await expect(page.getByTestId('customer-unknown-result')).toBeVisible();await expect(page.getByText(german.customerSaved,{exact:true})).toHaveCount(0);await expect(field(page,'displayName')).toBeDisabled();
  expect((await matchingCustomers(page,'B2C',name)).items).toHaveLength(1);
  await page.getByTestId('customer-retry-command').click();await expect(page.getByTestId('customer-record')).toBeVisible();expect(requests).toHaveLength(2);expect(requests[1]).toEqual(requests[0]);expect((await matchingCustomers(page,'B2C',name)).items).toHaveLength(1);
});

test('dirty navigation warns, supports staying, and browser Back offers a return to the RAM draft',async({page})=>{
  await page.goto('/orders');await page.getByRole('navigation',{name:german.navigationLabel,exact:true}).getByRole('link',{name:german.navCustomers,exact:true}).click();
  await page.getByTestId('customer-create').click();const draft=unique('Unsaved');await put(page,'displayName',draft);
  await page.getByRole('navigation',{name:german.navigationLabel,exact:true}).getByRole('link',{name:german.navOrganizations,exact:true}).click();
  await expect(page.getByRole('dialog',{name:german.customerUnsavedTitle,exact:true})).toBeVisible();await page.getByRole('button',{name:german.customerKeepEditing,exact:true}).click();await expect(field(page,'displayName')).toHaveValue(draft);
  await page.goBack();await expect(page).toHaveURL(/\/orders$/);await expect(page.getByTestId('customer-unsaved-notice')).toBeVisible();
  await page.getByRole('button',{name:german.customerReturnToForm,exact:true}).click();await expect(field(page,'displayName')).toHaveValue(draft);
  await page.getByRole('navigation',{name:german.navigationLabel,exact:true}).getByRole('link',{name:german.navOrganizations,exact:true}).click();await page.getByRole('button',{name:german.customerDiscardAndLeave,exact:true}).click();await expect(page).toHaveURL(/\/organizations$/);
  expect((await matchingCustomers(page,'B2C',draft)).items).toHaveLength(0);
});

test('logout immediately clears private drafts in both tabs without a dirty prompt or old-data resurrection',async({page,context})=>{
  await newCustomer(page);const privateDraft=unique('Private RAM');await put(page,'displayName',privateDraft);
  const other=await context.newPage();await other.goto('/operations');const dialogs:string[]=[];page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss();});other.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss();});
  await other.getByRole('button',{name:german.accessSignOut,exact:true}).click();await expect(page.getByTestId('app-shell')).toHaveCount(0);await expect(other.getByTestId('app-shell')).toHaveCount(0);expect(dialogs).toEqual([]);
  expect(await page.locator('body').innerText()).not.toContain(privateDraft);
  await expect(other).toHaveURL(/\/login$/);
  await loginAfterLogout(page,'management');await page.goto('/customers');await page.getByTestId('customer-create').click();await expect(field(page,'displayName')).toHaveValue('');expect(await page.locator('body').innerText()).not.toContain(privateDraft);
  await other.close();
});

test('late committed read responses cannot restore PII after logout or a different employee login',async({page})=>{
  const receipt=await customerFixture(page,'B2C',unique('Delayed private'));let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});let reached!:()=>void;const intercepted=new Promise<void>(resolve=>{reached=resolve;});
  await page.route('**/api/customer-workspace/get',async route=>{const response=await route.fetch();reached();await held;try{await route.fulfill({response});}catch{/* The old actor's request is expected to have been cancelled. */}});
  await page.goto(`/customers/${receipt.accountId}`);await intercepted;await page.getByRole('button',{name:german.accessSignOut,exact:true}).click();await expect(page.getByTestId('app-shell')).toHaveCount(0);release();await page.unroute('**/api/customer-workspace/get');
  const worker=accessFixture('processing');
  await expect(page.getByRole('heading',{name:german.accessLoginTitle,exact:true})).toBeVisible({timeout:15000});
  await page.getByLabel(german.accessLogin,{exact:true}).fill(worker.login);
  await page.getByLabel(german.accessPassword,{exact:true}).fill(worker.password);
  await page.getByRole('button',{name:german.accessSignIn,exact:true}).click();
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await page.goto('/processing');await page.waitForLoadState('networkidle');await expect(page.getByTestId('customer-record')).toHaveCount(0);expect(await page.locator('body').innerText()).not.toContain('Delayed private');
});

test('customer forms keep opaque text, keyboard focus, short-window access, reduced motion and DE/RU accessibility',async({page},info)=>{
  // T-002: start collecting once the customer page has loaded. Reads of the page left behind (session, watch) are
  // cancelled by the navigation, and WebKit reports them as page errors up to the new page's load event.
  await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:1366,height:560});
  await page.goto('/customers');const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.getByTestId('customer-create').click();await expect(field(page,'displayName')).toBeVisible();await put(page,'displayName',"TEST <img src=x onerror=alert('TEST')>");
  for(const locale of ['de','ru'] as const){
    await page.getByRole('button',{name:locale==='de'?german.germanLanguage:german.russianLanguage,exact:true}).click();await expect(field(page,'displayName')).toHaveValue("TEST <img src=x onerror=alert('TEST')>");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(await page.getByTestId('customer-editor').locator('img').count()).toBe(0);
    const audit=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(audit.violations).toEqual([]);
    expect(await page.evaluate(()=>document.getAnimations().filter(item=>item.playState==='running').length)).toBe(0);
  }
  await page.addStyleTag({content:'html { font-size: 200% !important; }'});await page.getByTestId('customer-save').scrollIntoViewIfNeeded();await expect(page.getByTestId('customer-save')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await capture(page,'form-text200-short-ru',info.project.name);
  await field(page,'displayName').focus();await page.keyboard.press('Tab');expect(await page.evaluate(()=>document.activeElement?.closest('[data-testid="customer-editor"]')!==null)).toBe(true);
  await page.getByTestId('customer-save').focus();await expect(page.getByTestId('customer-save')).toBeFocused();
  expect(errors).toEqual([]);
});

test('native motion uses transform-only frames and cancels when reduced motion changes or protected DOM closes',async({page})=>{
  await page.addInitScript(()=>{
    const calls:{properties:string[];duration:unknown;cancelled:boolean}[]=[];
    Object.defineProperty(window,'rsTestMotion',{value:calls});
    const original=Element.prototype.animate;
    Element.prototype.animate=function(keyframes,options){
      const entry={properties:Array.isArray(keyframes)?[...new Set(keyframes.flatMap(frame=>Object.keys(frame)))]:Object.keys(keyframes??{}),duration:typeof options==='object'?options.duration:options,cancelled:false};
      calls.push(entry);const animation=original.call(this,keyframes,options),cancel=animation.cancel.bind(animation);animation.cancel=()=>{entry.cancelled=true;cancel();};return animation;
    };
  });
  await page.emulateMedia({reducedMotion:'no-preference'});await page.goto('/customers');
  // Only this cancellation probe lengthens the visual duration to observe an active native animation reliably.
  await page.addStyleTag({content:':root { --rs-os-dialog-motion-duration: 3000ms !important; }'});
  await page.getByTestId('customer-create').click();await expect(field(page,'displayName')).toBeVisible();
  const evidence=await page.evaluate(()=>Reflect.get(window,'rsTestMotion') as {properties:string[];duration:unknown;cancelled:boolean}[]);
  expect(evidence.some(item=>item.duration===3000)).toBe(true);expect(evidence.every(item=>item.properties.every(property=>property==='transform'))).toBe(true);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect.poll(async()=>page.evaluate(()=>(Reflect.get(window,'rsTestMotion') as {duration:unknown;cancelled:boolean}[]).some(item=>item.duration===3000&&item.cancelled))).toBe(true);
  await put(page,'displayName',unique('Motion private'));await page.getByRole('button',{name:german.accessSignOut,exact:true}).click();await expect(page.locator('dialog[open]')).toHaveCount(0);await expect(page.getByTestId('app-shell')).toHaveCount(0);
  expect(await page.evaluate(()=>document.getAnimations().some(animation=>animation.effect instanceof KeyframeEffect&&animation.effect.target instanceof Element&&animation.effect.target.closest('[data-testid="app-shell"]')))).toBe(false);
});

test('native reload warning preserves unsaved input when the employee chooses to stay',async({page})=>{
  await newCustomer(page);const draft=unique('Reload warning');await put(page,'displayName',draft);
  const warning=page.waitForEvent('dialog');const reload=page.evaluate(()=>window.location.reload()).catch(()=>null);const dialog=await warning;expect(dialog.type()).toBe('beforeunload');await dialog.dismiss();await reload;
  await expect(field(page,'displayName')).toHaveValue(draft);expect((await matchingCustomers(page,'B2C',draft)).items).toHaveLength(0);
});

test('persisted customer text is rendered as text without executing HTML or creating unsafe links',async({page})=>{
  const name=`TEST <img src=x onerror=alert('TEST')> ${randomUUID().slice(0,8)}`,dialogs:string[]=[];
  page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.dismiss();});
  const receipt=await customerFixture(page,'B2C',name);await page.goto(`/customers/${receipt.accountId}`);
  await expect(page.getByRole('heading',{level:1,name,exact:true})).toBeVisible();expect(await page.getByTestId('customer-record').locator('img,script,a[href^="javascript:"]').count()).toBe(0);expect(dialogs).toEqual([]);
});

test('entering DEMO warns about a persistent draft and never leaves a writable customer form under the DEMO banner',async({page})=>{
  const writes:string[]=[];page.on('request',request=>{if(request.method()==='POST'&&/\/api\/customer-workspace\/(?:create-|update-|archive-)/.test(new URL(request.url()).pathname))writes.push(request.url());});
  await newCustomer(page);const draft=unique('Mode boundary');await put(page,'displayName',draft);
  await page.getByRole('button',{name:german.demoEnable,exact:true}).click();await expect(page.getByRole('dialog',{name:german.customerUnsavedTitle,exact:true})).toBeVisible();
  await page.getByRole('button',{name:german.customerKeepEditing,exact:true}).click();await expect(field(page,'displayName')).toHaveValue(draft);await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await page.getByRole('button',{name:german.demoEnable,exact:true}).click();await page.getByRole('button',{name:german.customerDiscardAndLeave,exact:true}).click();await expect(page.getByTestId('demo-banner')).toBeVisible();await expect(page.getByTestId('customer-editor')).toHaveCount(0);await expect(page.getByTestId('customer-save')).toHaveCount(0);
  await page.getByRole('button',{name:german.demoDisable,exact:true}).click();await page.getByTestId('customer-create').click();await expect(field(page,'displayName')).toHaveValue('');expect(writes).toEqual([]);expect((await matchingCustomers(page,'B2C',draft)).items).toHaveLength(0);
});

test('a delayed older search cannot replace a newer query, and Back retains the current server search context',async({page})=>{
  const oldName=unique('Ältere Suche'),newName=unique('Новый поиск');const old=await customerFixture(page,'B2C',oldName),current=await customerFixture(page,'B2C',newName);
  let release!:()=>void,reached!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;}),intercepted=new Promise<void>(resolve=>{reached=resolve;});
  await page.route('**/api/customer-workspace/search',async route=>{if(route.request().postDataJSON().query===oldName){const response=await route.fetch();reached();await held;try{await route.fulfill({response});}catch{/* Superseded read is expected to be aborted. */}}else await route.continue();});
  await page.goto('/customers');await page.getByTestId('customer-search').fill(oldName);await intercepted;await page.getByTestId('customer-search').fill(newName);await expect(page.locator(`a[href="/customers/${current.accountId}"]`)).toBeVisible();release();await page.waitForLoadState('networkidle');
  await expect(page.locator(`a[href="/customers/${old.accountId}"]`)).toHaveCount(0);await expect(page.getByTestId('customer-search')).toHaveValue(newName);expect(new URL(page.url()).search).toBe('');
  await page.locator(`a[href="/customers/${current.accountId}"]`).click();await expect(page.getByTestId('customer-record')).toBeVisible();await page.goBack();await expect(page.getByTestId('customer-search')).toHaveValue(newName);await expect(page.locator(`a[href="/customers/${current.accountId}"]`)).toBeVisible();
});

test('customer pagination requests bounded server pages and preserves a stable sort',async({page})=>{
  const stem=unique('Page');await Promise.all(Array.from({length:21},(_,index)=>customerFixture(page,'B2C',`${stem} ${String(index).padStart(2,'0')}`)));
  const requests:{limit:number;offset:number}[]=[];page.on('request',request=>{if(new URL(request.url()).pathname==='/api/customer-workspace/search'){const body=request.postDataJSON();if(body.query===stem)requests.push({limit:body.limit,offset:body.offset});}});
  await page.goto('/customers');await page.getByTestId('customer-search').fill(stem);await page.getByLabel(german.sortLabel,{exact:true}).selectOption('name-asc');await expect(page.getByTestId('customer-search')).toHaveValue(stem);
  await expect(page.locator('table tbody tr')).toHaveCount(20);await expect(page.locator('table tbody tr').first()).toContainText(`${stem} 00`);await page.getByRole('button',{name:german.customerNextPage,exact:true}).click();
  await expect(page.locator('table tbody tr')).toHaveCount(1);await expect(page.locator('table tbody tr').first()).toContainText(`${stem} 20`);await expect(page.getByRole('button',{name:german.customerNextPage,exact:true})).toBeDisabled();
  await page.getByRole('button',{name:german.customerPreviousPage,exact:true}).click();await expect(page.locator('table tbody tr')).toHaveCount(20);expect(requests.some(item=>item.limit===20&&item.offset===20)).toBe(true);expect(requests.every(item=>item.limit<=50)).toBe(true);
});

test('new contact and unit forms recover from parent version conflicts while retaining entered values',async({page})=>{
  const org=await customerFixture(page,'B2B',unique('New child conflict'));await page.goto(`/organizations/${org.accountId}`);await expect(page.getByTestId('customer-record')).toBeVisible();
  for(const entity of ['unit','contact'] as const){
    await page.getByTestId(`organization-add-${entity}`).click();const inputName=unique(`Pending ${entity}`),input=field(page,entity==='unit'?'name':'displayName');await input.fill(inputName);
    const before=await storedCustomer(page,org);const update=await customerCommand(page,'update-organization',{commandId:randomUUID(),id:org.accountId,expectedVersion:before.version,legalName:unique('Other operator')});expect(update.status()).toBe(200);
    await save(page);await expect(page.getByTestId('customer-conflict')).toBeVisible();await page.getByTestId('customer-conflict').getByRole('button',{name:german.accessReload,exact:true}).click();await expect(input).toHaveValue(inputName);await expect(page.getByTestId('customer-conflict')).toHaveCount(0);await save(page);
    await expect(page.getByTestId(entity==='unit'?'organization-units':'organization-contacts')).toContainText(inputName);await expect(page.getByTestId('customer-editor')).toHaveCount(0);
  }
});

test('customer controls wait for hydration and keep fast search input after the scripts become available',async({page})=>{
  const name=unique('Hydration input'),customer=await customerFixture(page,'B2C',name);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/_next/static/**/*.js',async route=>{await gate;try{await route.continue();}catch{/* Closing this isolated page may cancel a held script. */}});
  try{
    await page.goto('/customers',{waitUntil:'commit'});await expect(page.getByRole('heading',{level:1,name:german.navCustomers,exact:true})).toBeVisible();
    // An employee cannot type into a server-rendered control before its change handler exists.
    await expect(page.getByTestId('customer-search')).toHaveCount(0);await expect(page.getByTestId('customer-create')).toHaveCount(0);
    release();await expect(page.getByTestId('customer-search')).toBeVisible();await page.getByTestId('customer-search').fill(name);await page.getByLabel(german.sortLabel,{exact:true}).selectOption('name-asc');await expect(page.getByTestId('customer-search')).toHaveValue(name);await expect(page.locator(`a[href="/customers/${customer.accountId}"]`)).toBeVisible();
  }finally{release();}
});
