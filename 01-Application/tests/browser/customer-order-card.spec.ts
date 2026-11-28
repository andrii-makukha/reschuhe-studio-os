import {test,expect,type Page} from '@playwright/test';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {PDFDocument,PDFName,PDFRawStream} from 'pdf-lib';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
import {registered,post,data,command,service,tax,price,agree} from '../support/pricing-browser';
import {acceptDeskPrices} from '../support/document-browser';
import {act,readBoard,readQueue,markReady} from '../support/pickup-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import type {OrderDetail} from '../../src/order-workspace/order-contract';
import type {PickupReceipt} from '../../src/pickup/pickup-contract';
import type {CardView} from '../../src/order-card/contract';
import {included} from '../../src/service-pricing/studio-price-list';

const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const compact=(text:string)=>text.replace(/\s+/gu,' ').trim();
async function cardApi(page:Page,body:object,pdf=false,origin=accessOrigin){
  const session=(await sessionState(page.request,origin)).session;
  return page.request.post(origin+'/api/order-card'+(pdf?'/pdf':''),{
    headers:{Origin:origin,'X-CSRF-Token':session?.csrfToken??''},data:body});
}
async function picture(page:Page,visit:string,stage:string,angle:string,fixture:string,replaces?:string) {
  const session=(await sessionState(page.request)).session!;
  const image=await readFile('tests/fixtures/passport/'+fixture+'.jpg');
  const response=await page.request.post(accessOrigin+'/api/passport/upload',{
    headers:{Origin:accessOrigin,'X-CSRF-Token':session.csrfToken,'Content-Type':'image/jpeg','X-Visit-Id':visit,'X-Command-Id':randomUUID(),
      'X-Photo-Details':encodeURIComponent(JSON.stringify({stage,angle,caption:'PRIVATE_CAPTION',...(replaces?{replaces,reason:'PRIVATE_REASON'}:{})}))},data:image});
  const {id}=await data<{id:string}>(response);
  const raw=await post(page,'passport','photo',{visitId:visit,photoId:id,variant:'display'});await expect(raw).toBeOK();
  return {id,hash:sha(await raw.body())};
}
async function inspectPdf(file:string){
  const bytes=await readFile(file),pdf=await PDFDocument.load(bytes);
  const images=pdf.context.enumerateIndirectObjects().flatMap(([,obj])=>obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))===PDFName.of('Image')?[sha(obj.getContents())]:[]);
  const pages=JSON.parse(execFileSync('/usr/bin/swift',['tests/support/read-timesheet-pdf.swift',file],{encoding:'utf8'})) as string[];
  return {text:compact(pages.join(' ')),hash:sha(bytes),images,numberOfPages:pages.length};
}
test('the reception issues two visit-specific customer cards, selects exact images and reopens the same PDF after restore',async({page,browser},info)=>{
  test.setTimeout(150000);
  const manager=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  try{
    await signIn(manager,'management',{navigate:false});await signIn(worker,'processing',{navigate:false});
    await data(await command(manager,'install-studio-list',{commandId:randomUUID(),taxConfigurationId:null}));
    await signIn(page,'reception');await page.getByRole('button',{name:'Русский',exact:true}).click();
    const {intake}=await registered(page,'B2C',[{category:'Sneaker',description:'Sneaker · Nike · Air Max 90',size:'42',conditionNote:'Leicht verschmutzt',
      observations:'PRIVATE_OBSERVATION',defects:[{kind:'scratch',zone:'heel',side:'left'}]}]);
    const first=intake.items[0]!,visit1=first.photoVisitId!;
    const view=async(orderId:string,locale='de')=>data<CardView>(await cardApi(page,{action:'view',orderId,locale}));
    await page.goto('/orders/'+intake.id);
    await expect(page.getByTestId('order-card').getByRole('link',{name:'Перейти к услугам и цене'})).toHaveAttribute('href','#order-services');
    expect((await cardApi(page,{action:'view',orderId:intake.id,locale:'de'})).status()).toBe(409);
    const old=await picture(page,visit1,'before','overall','second-after');
    const before=await picture(page,visit1,'before','overall','first-before',old.id);
    const unselected=await picture(page,visit1,'defect','detail','second-before');
    const after=await picture(page,visit1,'after','overall','first-after');
    await acceptDeskPrices(page,intake.id);
    const panel=page.getByTestId('order-card');
    async function open(orderId:string){
      await page.goto('/orders/'+orderId);await page.getByRole('link',{name:'Карта заказа ↓'}).click();
      await panel.getByRole('button',{name:'Подготовить карту заказа'}).click();await expect(panel.getByTestId('order-card-content')).toBeVisible();
    }
    async function issue(file:string){
      const issueButton=panel.getByRole('button',{name:'Выпустить карту в PDF'});
      const issued=page.waitForRequest(r=>r.url().endsWith('/api/order-card') && r.postDataJSON()?.action==='issue');
      await issueButton.click();const commandBody=(await issued).postDataJSON();
      const viewer=panel.getByTestId('order-card-pdf');await expect(viewer.locator('canvas')).toBeVisible();
      const download=page.waitForEvent('download');await viewer.getByRole('link',{name:'Скачать PDF'}).click();
      await (await download).saveAs(info.outputPath(file));return {pdf:await inspectPdf(info.outputPath(file)),commandBody,viewer};
    }
    await open(intake.id);
    await expect(panel.locator('.card-photo-tile img')).toHaveCount(3);await expect(panel.locator('input:checked')).toHaveCount(0);
    const initial=await view(intake.id);
    expect(initial.photos.map(p=>p.id)).toEqual([before.id,unselected.id,after.id]);
    expect(JSON.stringify(initial)).not.toMatch(/PRIVATE_|assignedBy|evidence|unitPriceCents|original_hash|calculation/);
    const payload={action:'issue',orderId:intake.id,locale:'de',version:0,review:initial.review,confirmed:true,photos:[old.id],commandId:randomUUID()};
    expect((await cardApi(page,payload)).status()).toBe(409);
    expect((await cardApi(worker,{action:'view',orderId:intake.id,locale:'de'})).status()).toBe(403);
    for(const i of [0,2])await panel.locator('.card-photo-tile input').nth(i).check();
    await expect(panel.getByRole('button',{name:'Выпустить карту в PDF'})).toBeDisabled();
    await panel.getByRole('checkbox',{name:/Я проверил/}).check();
    await panel.getByTestId('order-card-content').screenshot({path:info.outputPath('selection.png')});
    const one=await issue('visit-1-de.pdf');
    expect(one.pdf.images).toEqual([before.hash,after.hash]);expect(one.pdf.numberOfPages).toBe(2);
    for(const phrase of [intake.number!,first.assetNumber!,'Auftragskarte','Kratzer','Ferse','Links','Leicht verschmutzt','M · Niedrige Schuhe','Imprägnierung / Schutz',included.de,'26,98'])expect(one.pdf.text).toContain(phrase);
    expect(one.pdf.text).not.toMatch(/PRIVATE_|Inkasso|IBAN|TEST reception|TEST management/);
    await one.viewer.getByRole('button',{name:'Следующая страница'}).click();await expect(one.viewer.locator('canvas')).toBeVisible();
    await one.viewer.locator('canvas').screenshot({path:info.outputPath('photo-page.png')});
    expect(initial.history).toHaveLength(0);
    const issued1=(await view(intake.id)).history[0]!;
    expect((await cardApi(page,one.commandBody)).status()).toBe(200);
    expect((await view(intake.id)).history).toHaveLength(1);
    const lot=(await readQueue(manager,intake.number!)).lots[0]!;
    await markReady(manager,worker,intake.number!,lot);
    const placement=(await readBoard(manager,intake.id)).lots[0]!;
    await data(await act(page,{action:'pickup-issue',commandId:randomUUID(),orderId:intake.id,tag:lot.tag,
      expectedVersion:placement.placementVersion,qualityVersion:placement.qualityVersion,verified:true,recipient:'TEST handover'}));
    const next=await data<PickupReceipt>(await act(page,{action:'aftercare-visit',orderId:intake.id,tag:lot.tag,latestTag:lot.tag,commandId:randomUUID(),
      verified:true,shelf:'P-0001',defects:[{kind:'scuff',zone:'toe',side:'right'}],condition:'Feucht bei Annahme'}));
    const second=await data<OrderDetail>(await post(page,'order-workspace','get-order',{id:next.visit!.orderId}));
    const item=second.items[0]!;expect(item.assetNumber).toBe(first.assetNumber);expect(item.photoVisitId).not.toBe(visit1);
    await picture(page,item.photoVisitId!,'before','overall','second-before');
    const nextAfter=await picture(page,item.photoVisitId!,'after','sole','second-after');
    await acceptDeskPrices(page,second.id);await open(second.id);
    await panel.getByLabel('Язык карты для клиента').selectOption('ru');
    await expect(panel.getByTestId('order-card-content')).toHaveAttribute('lang','ru');
    const secondView=await view(second.id,'ru');
    expect((await cardApi(page,{...payload,orderId:second.id,locale:'ru',review:secondView.review,photos:[after.id],commandId:randomUUID()})).status()).toBe(409);
    expect((await cardApi(page,{id:issued1.id,orderId:second.id},true)).status()).toBe(409);
    await panel.locator('.card-photo-tile input').nth(1).check();await panel.getByRole('checkbox',{name:/Я проверил/}).check();
    const two=await issue('visit-2-ru.pdf');
    expect(two.pdf.images).toEqual([nextAfter.hash]);
    for(const text of [first.assetNumber!,second.number!,'Карта заказа','Влажная при приёмке','Потёртость','Носок','Правая','Защитная пропитка',included.ru,'26,98'])expect(two.pdf.text).toContain(text);
    expect(two.pdf.text).not.toMatch(/PRIVATE_|Kratzer|Царапина/);
    const download1={orderId:intake.id,id:issued1.id},download2={orderId:second.id,id:(await view(second.id)).history[0]!.id};
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const desk=await restored.page();await restored.login(desk,'reception');
      for(const [ref,hash] of [[download1,one.pdf.hash],[download2,two.pdf.hash]] as const){
        const response=await cardApi(desk,ref,true,restored.origin);await expect(response).toBeOK();expect(sha(await response.body())).toBe(hash);
      }
    }finally{await restored.close();}
    await data(await post(page,'passport','privacy',{action:'open',visitId:visit1,commandId:randomUUID()}));
    expect((await cardApi(page,download1,true)).status()).toBe(409);
    expect((await cardApi(worker,download2,true)).status()).toBe(403);
    const still=await cardApi(page,download2,true);expect(still.headers()['cache-control']).toContain('no-store');expect(sha(await still.body())).toBe(two.pdf.hash);
    await open(intake.id);await expect(panel.locator('.card-photo-tile')).toHaveCount(0);
    const zero=await issue('without-photos.pdf');expect(zero.pdf.images).toEqual([]);expect(zero.pdf.numberOfPages).toBe(1);
    await writeFile(info.outputPath('acceptance.json'),JSON.stringify({browser:info.project.name,asset:first.assetNumber,visits:[intake.number,second.number],
      editions:[one.pdf,two.pdf,zero.pdf].map(p=>({sha256:p.hash,photos:p.images.length,pages:p.numberOfPages,photoHashes:p.images})),restoredExactBytes:true},null,2));
  }finally{await manager.close();await worker.close();}
});

test('a club card keeps a group and an identified pair separate and concurrent issuance creates one revision',async({page},info)=>{
  test.setTimeout(70000);
  await signIn(page,'management',{navigate:false});
  const {intake}=await registered(page,'B2B',[
    {mode:'group',quantity:8,category:'Sportschuhe',description:'Vereinsgruppe',conditionNote:'Stark verschmutzt',observations:'PRIVATE_CLUB'},
    {category:'Sneaker',description:'Einzelpaar',conditionNote:'Sohle abgenutzt'}]);
  const catalog=await service(page,{nameDe:'Vereinsreinigung',nameRu:'Чистка для клуба'}),rate=await tax(page);
  const published=await price(page,catalog.receipt.entityId,rate.receipt.entityId,{kind:'B2B',amount:'10,00'});
  await agree(page,intake,catalog.receipt.entityId,published.entityId);
  const read=()=>cardApi(page,{action:'view',orderId:intake.id,locale:'de'}).then(r=>data<CardView>(r));
  const original=await read();
  expect(original.card.items.map(item=>[item.description,item.assetNumber,item.quantity])).toEqual([
    ['Vereinsgruppe',null,'8 Paare'],['Einzelpaar',intake.items[1]!.assetNumber,'1 Paar']]);
  expect(original.card.items.map(item=>item.services[0]!.grossCents)).toEqual([8000,1000]);expect(original.card.grossCents).toBe(9000);
  const issue={action:'issue',orderId:intake.id,locale:'de',version:0,review:original.review,photos:[],confirmed:false};
  const responses=await Promise.all([1,2].map(()=>cardApi(page,{...issue,commandId:randomUUID()})));
  expect(responses.map(r=>r.status()).sort()).toEqual([200,409]);
  const issued=(await read()).history;expect(issued).toHaveLength(1);
  const response=await cardApi(page,{orderId:intake.id,id:issued[0]!.id},true);await expect(response).toBeOK();
  const file=info.outputPath('club.pdf');await writeFile(file,await response.body());
  const pdf=await inspectPdf(file);
  for(const snippet of ['Vereinsgruppe','8 Paare','Einzelpaar','1 Paar',intake.items[1]!.assetNumber!,'80,00','10,00','90,00'])expect(pdf.text).toContain(snippet);
  expect(pdf.images).toEqual([]);expect(pdf.text).not.toContain('PRIVATE_CLUB');
});
