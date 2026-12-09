import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {accessOrigin,signIn} from '../support/access-browser';
import {data,service,tax,price,registered,agree,post} from '../support/pricing-browser';
import {act,readQueue} from '../support/pickup-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import type {InventoryView} from '../../src/inventory/profile';
import type {StockEntry} from '../../src/inventory/materials';
import type {QueuePage} from '../../src/processing/queue-contract';

test('receive a 500 ml bottle, charge 48 ml to eight pairs and reconcile the restored ledger',async({page,browser},info)=>{
  test.setTimeout(100000);
  page.setDefaultTimeout(10000);
  await signIn(page,'management',{navigate:false});
  const svc=await service(page),rule=await tax(page),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
  const {intake}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'TEST Sportschuhe'}]);
  await agree(page,intake,svc.receipt.entityId,rate.entityId);
  const number=intake.number!, root=(await readQueue(page,number)).lots[0]!;
  await data(await act(page,{action:'split',lotId:root.id,expectedVersion:0,first:22,second:8,commandId:randomUUID()}));
  const small=(await readQueue(page,number)).lots.find(l=>l.quantity===8)!;
  await page.goto('/processing');await expect(page.locator('.stock-shelf')).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link',{name:'Lager',exact:true}).first().click();
  await expect(page).toHaveURL(/\/inventory$/);
  const tiles=page.locator('.inventory-tile'),shelf=page.getByRole('dialog');
  await expect(tiles).toHaveCount(8);
  await expect(page.locator('.inventory-cards.grid')).toBeVisible();
  await page.evaluate(async()=>{
    await Promise.all(Array.from(document.querySelectorAll('.inventory-art image')).map(async el=>{
      const img=new Image();img.src=el.getAttribute('href')!;await img.decode();
    }));
  });
  await page.screenshot({path:info.outputPath('catalog.png')});
  await page.getByRole('button',{name:'Liste',exact:true}).click();
  await expect(page.locator('.inventory-cards.list')).toBeVisible();
  await tiles.filter({hasText:'Trockenreiniger'}).click();
  await expect(shelf.getByLabel('Füllmenge je Dose (ml)')).toBeVisible();
  await shelf.getByRole('button',{name:'Schließen'}).click();
  await tiles.filter({hasText:'Mildreiniger'}).click();
  await shelf.getByRole('button',{name:'Русский'}).click();
  await expect(shelf).toContainText('Растворитель');
  await shelf.locator('summary',{hasText:'Beschreibung bearbeiten'}).click();
  const editedText=shelf.getByLabel('Beschreibung · Русский');
  await editedText.fill('Несохранённый текст.');
  const inventory=await data(await act(page,{action:'inventory-view'})) as InventoryView;
  expect(inventory.profiles.map(p=>p.code)).toEqual(Array.from('ABCDHIJK'));
  for(const item of inventory.profiles){
    expect(item.bodyRu).toContain('Применение');
    expect(item.bodyDe).toContain('Anwendung');
  }
  const reception=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(reception,'reception',{navigate:false});
    await reception.goto('/inventory');
    await expect(reception.locator('.inventory-tile')).toHaveCount(8);
    expect((await act(reception,{action:'stock-history'})).status()).toBe(403);
  } finally {await reception.close();}
  const original=inventory.profiles.find(p=>p.code==='C')!;
  await data(await act(page,{action:'material-profile',commandId:randomUUID(),expectedVersion:original.revision,code:'C',
    titleRu:original.titleRu,titleDe:original.titleDe,bodyDe:original.bodyDe,bodyRu:'Новая версия во втором окне.'}));
  await expect(shelf.getByRole('button',{name:'Gespeicherte Version öffnen'})).toBeVisible({timeout:10000});
  await expect(editedText).toHaveValue('Несохранённый текст.');
  await expect(shelf.getByRole('button',{name:'Texte speichern'})).toBeDisabled();
  await shelf.getByRole('button',{name:'Gespeicherte Version öffnen'}).click();
  await expect(editedText).toHaveValue('Новая версия во втором окне.');
  await editedText.fill('Учебная проверка описания C.');
  await shelf.getByRole('button',{name:'Texte speichern'}).click();
  await expect(shelf.locator('p[lang="ru"]')).toHaveText('Учебная проверка описания C.');
  await shelf.getByLabel('Füllmenge je Flasche (ml)').fill('500');
  await shelf.getByRole('button',{name:'Füllmenge speichern'}).click();
  await expect(shelf).toContainText('0 ml');
  await shelf.getByLabel('Anzahl Flaschen').fill('1');
  await shelf.getByLabel('Nettopreis je Flasche (€)').fill('12,50');
  const receive=page.waitForRequest(r=>r.url().endsWith('/processing/actions')&&r.method()==='POST'&&r.postDataJSON()?.action==='material-receive');
  await shelf.getByRole('button',{name:'Wareneingang buchen'}).click();
  await expect(shelf).toContainText('500 ml');
  await data(await act(page,(await receive).postDataJSON()));
  const card=(await readQueue(page,number)).materials![0]!;
  expect(card).toMatchObject({bottleMl:500,received:50000,balance:50000,version:1});
  const worker=await browser.newPage({baseURL:accessOrigin});
  try{
    await signIn(worker,'processing',{navigate:false});
    expect((await act(worker,{action:'stock-history',materialId:card.id})).status()).toBe(403);
    expect((await act(worker,(await receive).postDataJSON())).status()).toBe(403);
    await data(await act(worker,{action:'claim',lotId:small.id,expectedVersion:0,commandId:randomUUID()}));
    await worker.goto('/inventory');
    await worker.getByRole('button',{name:'Русский',exact:true}).first().click();
    await expect(worker.getByRole('heading',{name:'Склад',exact:true})).toBeVisible();
    await expect(worker.locator('.inventory-tile')).toHaveCount(8);
    await worker.setViewportSize({width:390,height:844});
    await worker.getByRole('button',{name:'Список',exact:true}).click();
    expect(await worker.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await worker.screenshot({path:info.outputPath('mobile-list.png')});
    await worker.setViewportSize({width:1280,height:720});
    await worker.getByRole('button',{name:'Deutsch',exact:true}).first().click();
    await worker.locator('.inventory-tile').filter({hasText:'Mildreiniger'}).click();
    const sheet=worker.getByRole('dialog');await sheet.getByRole('button',{name:'Русский'}).click();
    await expect(sheet).toContainText('Учебная проверка описания C.');
    await expect(sheet.getByLabel('Nettopreis je Flasche (€)')).toHaveCount(0);
    expect((await worker.request.get('/inventory/images/C')).headers()['content-type']).toContain('image/jpeg');
    expect((await act(worker,{action:'material-profile'})).status()).toBe(403);
    await worker.goto('/processing');
    const lot=worker.locator('[data-lot-id="'+small.id+'"]'), use=lot.locator('.stock-use');
    await use.locator('summary').click();
    await expect(use.locator('[data-preparation="unspecified"]')).toContainText('Verdünnung auf der Karte nicht angegeben');
    await expect(use.locator('[data-preparation] a')).toHaveAttribute('href','/inventory/images/C');
    await use.getByLabel('Gesamtverbrauch der Partie (ml)').fill('48');
    const write=worker.waitForRequest(r=>r.url().endsWith('/processing/actions')&&r.method()==='POST'&&r.postDataJSON()?.action==='material-use');
    await use.getByRole('button',{name:'Materialverbrauch buchen'}).click();
    await expect(use).toContainText('452 ml');
    const command=(await write).postDataJSON();
    await data(await act(worker,command));
    expect((await (await act(worker,{...command,expectedVersion:2,commandId:randomUUID(),amount:45201})).json()).error).toBe('STOCK_SHORT');
    const large=(await readQueue(page,number)).lots.find(l=>l.quantity===22)!;
    expect((await act(worker,{...command,expectedVersion:2,commandId:randomUUID(),lotId:large.id})).status()).toBe(409);
    await page.reload();await tiles.filter({hasText:'Mildreiniger'}).click();
    await shelf.locator('summary',{hasText:'Letzte 50 Bewegungen'}).click();
    await expect(shelf.locator('dd')).toHaveText(['500 ml','48 ml','452 ml']);
    await expect(shelf).toContainText(number+' · 8 Paar');
    await expect(shelf).toContainText('TEST processing');
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const manager=await restored.page();await restored.login(manager,'management');
      const board=await restored.read<QueuePage>(manager,'processing','queue',{query:number});
      expect(board.materials?.[0]).toMatchObject({balance:45200,version:2});
      const ledger=await restored.read<StockEntry[]>(manager,'processing','actions',{action:'stock-history',materialId:card.id});
      expect(ledger).toHaveLength(2);
      expect(ledger[0]).toMatchObject({delta:-4800,orderNumber:number,pairs:8,qualityVersion:0,serviceRu:svc.fields.nameRu,actor:'TEST processing'});
      expect(ledger[1]).toMatchObject({delta:50000,bottles:1,cents:1250,actor:'TEST management'});
      expect(ledger.reduce((sum,row)=>sum+row.delta,0)).toBe(board.materials![0]!.balance);
      const restoredWorker=await restored.page();await restored.login(restoredWorker,'processing');
      const race=await Promise.all([1,2].map(()=>post(restoredWorker,'processing','actions',{...command,expectedVersion:2,amount:40000,commandId:randomUUID()},restored.origin)));
      expect(race.map(reply=>reply.status()).sort()).toEqual([200,409]);
      const afterRace=await restored.read<QueuePage>(manager,'processing','queue',{query:number});
      expect(afterRace.materials?.[0]).toMatchObject({balance:5200,version:3});
      await writeFile(info.outputPath('stock.json'),JSON.stringify({browser:info.project.name,version:browser.version(),material:card.name,
        bottleMl:500,bottles:1,usedMl:48,pairs:8,balanceMl:452,duplicateReceiptAndUseIgnored:true,overdrawRefused:true,restored:true,concurrentUseStatuses:[200,409],ledger},null,2)+'\n');
    }finally{await restored.close();}
  }finally{await worker.close();}
});
