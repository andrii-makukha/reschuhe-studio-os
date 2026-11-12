import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import type { QueuePage } from '../../src/processing/queue-contract';
import type { PricingMutationResult } from '../../src/service-pricing/pricing-contract';
import { accessOrigin, signIn } from '../support/access-browser';
import { registered, tax, price, command, agree, post, data, unique } from '../support/pricing-browser';

const queue = (page: Page, fields = {}) => post(page,'processing','queue',fields);

test('07.1: acceptance reaches a second employee, keeps the two AS and group separate, and freezes the agreed service', async ({page,browser},info) => {
  await signIn(page,'management',{navigate:false});
  const worker = await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(worker,'processing',{navigate:false});
    const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(Date.now());
    const yesterday = new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10);
    const b2c = await registered(page,'B2C',[
      {category:'Sneaker',material:'Veloursleder',conditionNote:'Abrieb an der Ferse',observations:'Linke Ferse prüfen',dueDate:today},
      {category:'Stiefelette',material:'Glattleder',dueDate:yesterday}]);
    const group = await registered(page,'B2B',[{mode:'group',quantity:30,category:'Arbeitsschuhe',dueDate:null}]);
    const fields = {nameDe:'Reinigung und Pflege',nameRu:'Чистка и уход',descriptionDe:'Obermaterial reinigen und pflegen.',
      descriptionRu:'Очистить верх и нанести уход.',direction:'cleaning',units:['pair'],categories:[],status:'active'};
    const s = await data<PricingMutationResult>(await command(page,'create-service',{...fields,code:'TEST_'+unique(),commandId:randomUUID()}),201);
    const t = await tax(page), p = await price(page,s.entityId,t.receipt.entityId), b = await price(page,s.entityId,t.receipt.entityId,{kind:'B2B'});
    await worker.goto('/processing'); await expect(worker.getByText(de.queueEmpty,{exact:true})).toBeVisible();
    await agree(page,b2c.intake,s.entityId,p.entityId);
    await expect(worker.getByTestId('queue-lot')).toHaveCount(2,{timeout:8500});
    await agree(page,group.intake,s.entityId,b.entityId);
    await data(await command(page,'revise-service',{commandId:randomUUID(),serviceId:s.entityId,expectedVersion:1,...fields,
      status:'archived',nameDe:'Anderer Umfang',nameRu:'Другие условия',descriptionDe:'Neue Beschreibung',descriptionRu:'Новое описание'}));
    const payload = await data<QueuePage>(await queue(worker));
    expect(payload.total).toBe(3);
    expect(payload.lots.map(r=>r.assetNumber)).toEqual([b2c.intake.items[1]!.assetNumber,b2c.intake.items[0]!.assetNumber,null]);
    expect(payload.lots[2]).toMatchObject({quantity:30,unit:'pair',dueDate:null,state:'waiting'});
    for (const lot of payload.lots) {
      expect(Object.keys(lot).sort()).toEqual(['tag','shelf','quality','treatments','part','version','assignee','mine','id','orderNumber','assetNumber','position','state','category','material','condition','observations','dueDate','unit','quantity','services'].sort());
      expect(lot.quality).toEqual({stage:'working',version:0,scopeKey:expect.stringMatching(/^[a-f0-9]{64}$/),canSubmit:false,selfReview:false,cycle:1,task:null});
      expect(lot.services).toEqual([{lineId:expect.any(String),nameDe:fields.nameDe,nameRu:fields.nameRu,descriptionDe:fields.descriptionDe,descriptionRu:fields.descriptionRu}]);
    }
    expect(new Set(payload.lots.map(l=>l.services[0]!.lineId)).size).toBe(3);
    for (const [i,lot] of payload.lots.entries()){
      const part=await data<QueuePage>(await queue(worker,{limit:1,offset:i}));expect(part.lots.map(r=>r.id)).toEqual([lot.id]);
    }
    for (const [due,expected] of [['overdue',1],['today',1],['later',0],['undated',1]] as const){
      expect((await data<QueuePage>(await queue(worker,{due,state:'waiting'}))).total).toBe(expected);
    }
    expect((await data<QueuePage>(await queue(page))).lots).toEqual(payload.lots);
    await expect(worker.getByTestId('queue-lot')).toHaveCount(3,{timeout:8500});
    const reception=await browser.newPage({baseURL:accessOrigin});
    try {
      await signIn(reception,'reception',{navigate:false});await reception.goto('/orders/'+b2c.intake.id);
      await expect(reception.getByTestId('order-processing-summary')).toContainText(de.queueWaiting);
      await expect(reception.getByTestId('order-processing-summary')).toContainText(de.queueLots+': 2');
      expect((await queue(reception)).status()).toBe(403);
    } finally { await reception.close(); }
    await worker.screenshot({path:info.outputPath('queue-de.png'),fullPage:true,animations:'disabled'});
    await worker.getByLabel(de.queueDue).selectOption('undated');await expect(worker.getByTestId('queue-lot')).toHaveCount(1);
    await expect(worker.getByTestId('queue-lot')).toContainText('30');
    await worker.getByLabel(de.queueDue).selectOption('all');
    await worker.getByLabel(de.queueSearch).fill(b2c.intake.number!.toLowerCase());await worker.getByRole('button',{name:de.queueFind,exact:true}).click();
    await expect(worker.getByTestId('queue-lot')).toHaveCount(2);
    await worker.getByLabel(de.queueSearch).fill(b2c.intake.items[0]!.assetNumber!);await worker.getByLabel(de.queueSearch).press('Enter');
    await expect(worker.getByTestId('queue-lot')).toHaveCount(1);
    await worker.getByText(de.queueIntake,{exact:true}).click();await expect(worker.getByText('Abrieb an der Ferse',{exact:false})).toBeVisible();
    await worker.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    await expect(worker.getByTestId('queue-lot').getByText(fields.nameRu,{exact:true})).toBeVisible();
    await worker.emulateMedia({reducedMotion:'reduce'});await worker.setViewportSize({width:960,height:650});
    await worker.screenshot({path:info.outputPath('queue-ru.png'),fullPage:true,animations:'disabled'});
    await worker.addStyleTag({content:'html {font-size:200% !important}'});
    expect(await worker.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await worker.getByLabel(ru.queueSearch).fill('AS-000000');await worker.getByLabel(ru.queueSearch).press('Enter');
    await expect(worker.getByText(ru.queueNoMatches,{exact:true})).toBeVisible();
    await worker.getByRole('button',{name:ru.queueReset}).click();await expect(worker.getByTestId('queue-lot')).toHaveCount(3);
  } finally { await worker.close(); }
});

test('07.1: anonymous, technical admin and reception cannot retrieve queue rows or totals', async ({page})=>{
  expect((await queue(page)).status()).toBe(401);
  for (const role of ['admin','reception']) {
    await signIn(page,role,{navigate:false});const result=await queue(page,{query:'AS-'});
    expect(result.status()).toBe(403);expect(await result.json()).toEqual({ok:false,error:'FORBIDDEN'});
    expect(result.headers()['cache-control']).toContain('no-store');
    await page.goto('/processing');await expect(page.getByRole('main')).toContainText(de.accessDeniedTitle);
    await expect(page.getByTestId('processing-queue')).toHaveCount(0);
  }
});

test('07.1: request validation, failed read, recovery and DEMO stay distinct',async({page})=>{
  await signIn(page,'processing',{navigate:false});
  for(const fields of [{limit:31},{state:'unknown'},{query:'%'},{unexpected:true}]) expect((await queue(page,fields)).status()).toBe(400);
  await page.route('**/api/processing/queue',route=>route.fulfill({status:503,json:{ok:false,error:'STORAGE_UNAVAILABLE'}}));
  await page.goto('/processing');await expect(page.getByText(de.queueError,{exact:true})).toBeVisible();
  await expect(page.getByText(de.queueEmpty,{exact:true})).toHaveCount(0);
  await page.unroute('**/api/processing/queue');await page.getByRole('button',{name:de.retry,exact:true}).click();
  await expect(page.getByTestId('processing-queue')).toBeVisible();
  await page.getByRole('button',{name:de.demoEnable,exact:true}).click();await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.getByTestId('processing-queue')).toHaveCount(0);
  await page.getByRole('button',{name:de.demoDisable,exact:true}).click();await expect(page.getByTestId('processing-queue')).toBeVisible();
});
