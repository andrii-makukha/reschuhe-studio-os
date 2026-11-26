import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {accessOrigin,signIn} from '../support/access-browser';
import {data,service,tax,price,registered,agree} from '../support/pricing-browser';
import {act,readQueue} from '../support/pickup-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import type {InventoryView} from '../../src/inventory/profile';
import type {StockEntry,CountReason} from '../../src/inventory/materials';

test('a shelf count reconciles with service use and cannot overwrite a concurrent booking',async({page,browser},info)=>{
  test.setTimeout(90000);
  await signIn(page,'management',{navigate:false});
  const svc=await service(page),rule=await tax(page),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
  const {intake}=await registered(page,'B2B',[{mode:'group',quantity:8,category:'TEST Schuhe'}]);
  await agree(page,intake,svc.receipt.entityId,rate.entityId);
  const lot=(await readQueue(page,intake.number!)).lots[0]!,materialId=randomUUID();
  await data(await act(page,{action:'material-create',commandId:materialId,name:'ScarpaVapor C',productCode:'C',bottleMl:500}));
  await data(await act(page,{action:'material-receive',commandId:randomUUID(),materialId,expectedVersion:0,bottles:1,cents:1250}));
  await page.goto('/inventory');await page.locator('.inventory-tile').filter({hasText:'Mildreiniger'}).click();
  const sheet=page.getByRole('dialog'),start=sheet.getByRole('button',{name:'Bestand zählen'}),form=sheet.getByRole('form',{name:'Inventur'});
  await start.click();await form.getByLabel('Gezählter Bestand (ml)').fill('440');
  const worker=await browser.newPage({baseURL:accessOrigin});
  const base={action:'material-count',commandId:randomUUID(),materialId,expectedVersion:1,counted:44000,reason:'shortage',note:'TEST Fehlbestand'};
  try{
    await signIn(worker,'processing',{navigate:false});
    expect((await act(worker,base)).status()).toBe(403);
    await data(await act(worker,{action:'claim',lotId:lot.id,commandId:randomUUID(),expectedVersion:0}));
    await data(await act(worker,{action:'material-use',lotId:lot.id,assignmentVersion:1,qualityVersion:0,lineId:lot.services[0]!.lineId,materialId,amount:4800,expectedVersion:1,commandId:randomUUID()}));
    expect((await act(page,base)).status()).toBe(409);
    await expect(form.getByRole('button',{name:'Erneut zählen'})).toBeVisible({timeout:12000});
    await form.getByRole('button',{name:'Erneut zählen'}).click();
    await expect(form).toContainText('Buchbestand · 452 ml');
    async function count(value:string,reason:CountReason,note:string){
      await form.getByLabel('Gezählter Bestand (ml)').fill(value);
      if(reason!=='matched'){
        await form.getByLabel('Grund',{exact:true}).selectOption(reason);
        await form.getByLabel('Erläuterung').fill(note);
      }
      const command=page.waitForRequest(r=>r.url().endsWith('/processing/actions')&&r.postDataJSON()?.action==='material-count');
      await form.getByRole('button',{name:'Zählung bestätigen'}).click();
      await expect(start).toBeVisible();
      return (await command).postDataJSON();
    }
    const shortage=await count('440','shortage','TEST gezählt');
    await data(await act(page,shortage));
    expect((await act(page,{...shortage,note:'Geändert'})).status()).toBe(409);
    await sheet.getByRole('button',{name:'Schließen'}).click();
    const tile=page.locator('.inventory-tile').filter({hasText:'Mildreiniger'});
    await expect(tile).toContainText('Letzte Zählung · -12 ml');await tile.click();
    await start.click();await count('435,50','damage','TEST undicht');
    await start.click();await count('440,50','return','TEST Rückgabe');
    await start.click();await count('441','surplus','TEST Überschuss');
    await start.click();await count('441','matched','');
    const head=(await data<InventoryView>(await act(page,{action:'inventory-view'}))).cards[0]!;
    expect(head).toMatchObject({balance:44100,adjustment:-1100,received:50000,used:4800,initialUse:4800,latestCountDelta:0,version:7});
    for(const payload of [{counted:-1},{counted:0,reason:'return'},{counted:0,note:''}]){
      expect((await act(page,{...base,...payload,commandId:randomUUID(),expectedVersion:7})).status()).toBe(400);
    }
    const ledger=await data<StockEntry[]>(await act(page,{action:'stock-history',materialId}));
    expect(ledger.map(r=>r.delta)).toEqual([0,50,500,-450,-1200,-4800,50000]);
    await sheet.locator('summary',{hasText:'Letzte 50 Bewegungen'}).click();
    await expect(sheet).toContainText('Buchbestand · 452 ml → 440 ml · TEST gezählt');
    await sheet.getByRole('button',{name:'Schließen'}).click();
    await page.getByRole('button',{name:'Русский',exact:true}).first().click();
    await page.locator('.inventory-tile').filter({hasText:'Мягкий очиститель'}).click();
    await sheet.locator('summary',{hasText:'Последние 50 движений'}).click();
    await expect(sheet).toContainText('Возврат на склад');
    await expect(sheet).toContainText('Недостача');
    const history=sheet.locator('.inventory-detail ol');
    await history.scrollIntoViewIfNeeded();await history.screenshot({path:info.outputPath('ledger-ru.png')});
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const manager=await restored.page();await restored.login(manager,'management');
      expect(await restored.read<StockEntry[]>(manager,'processing','actions',{action:'stock-history',materialId})).toEqual(ledger);
    }finally{await restored.close();}
    await writeFile(info.outputPath('stock-count.json'),JSON.stringify({engine:info.project.name,receivedMl:500,serviceMl:48,shortageMl:12,damagedMl:4.5,returnedMl:5,surplusMl:.5,balanceMl:441,matched:true,staleRejected:true,repeatIgnored:true,restored:true},null,2));
  }finally{await worker.close();}
});
