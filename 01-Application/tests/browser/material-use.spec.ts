import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {accessOrigin,signIn} from '../support/access-browser';
import {data,service,tax,price,registered,createDraft,add,acceptInput,command} from '../support/pricing-browser';
import {act,readQueue} from '../support/pickup-browser';
import {startTestShift} from '../support/shift-browser';
import type {StockEntry} from '../../src/inventory/materials';

test('eight pairs use material for protection and only that service can receive a rework booking',async({page,browser},info)=>{
  test.setTimeout(90000);
  await signIn(page,'management',{navigate:false});
  const {intake}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'TEST Sportschuhe'}]);
  const rule=await tax(page);
  let draft=await createDraft(page,intake);
  for(const [nameDe,nameRu] of [['Reinigung','Чистка'],['Imprägnierung','Защита']]){
    const svc=await service(page,{nameDe,nameRu}),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
    draft=await add(page,intake.id,draft.version,intake.items[0]!.id,svc.receipt.entityId,rate.entityId);
  }
  await data(await command(page,'accept-pricing',await acceptInput(page,intake.id)));
  const number=intake.number!,root=(await readQueue(page,number)).lots[0]!;
  await data(await act(page,{action:'split',commandId:randomUUID(),lotId:root.id,first:22,second:8,expectedVersion:0}));
  const small=(await readQueue(page,number)).lots.find(row=>row.quantity===8)!;
  const materialId=randomUUID();
  await data(await act(page,{action:'material-create',commandId:materialId,productCode:'C',name:'ScarpaVapor C',bottleMl:500}));
  await data(await act(page,{action:'material-receive',commandId:randomUUID(),materialId,bottles:1,cents:1250,expectedVersion:0}));
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(worker,'processing',{navigate:false});
    await startTestShift(worker);
    await data(await act(worker,{action:'claim',lotId:small.id,expectedVersion:0,commandId:randomUUID()}));
    const coat=small.services.find(s=>s.nameRu==='Защита')!.lineId;
    const clean=small.services.find(s=>s.nameRu==='Чистка')!.lineId;
    const card=worker.locator('[data-lot-id="'+small.id+'"]'),form=card.locator('.stock-use');
    await worker.goto('/processing');
    await form.locator('summary').click();
    await form.getByLabel('Leistung',{exact:true}).selectOption(coat);
    await form.getByLabel('Gesamtverbrauch der Partie (ml)').fill('48');
    await form.getByRole('button',{name:'Materialverbrauch buchen'}).click();
    await expect(form).toContainText('452 ml');
    for(const lineId of [coat,clean]){
      for(const [v,action] of ['start','finish'].entries())
        await data(await act(worker,{action,commandId:randomUUID(),lotId:small.id,lineId,assignmentVersion:1,expectedVersion:v}));
    }
    const qc=async(action:string,detail?:object)=>{
      const lot=(await readQueue(page,number)).lots.find(l=>l.id===small.id)!;
      await data(await act(action==='qc-submit'?worker:page,{action,lotId:lot.id,expectedVersion:lot.quality.version,assignmentVersion:lot.version,
        scopeKey:lot.quality.scopeKey,commandId:randomUUID(),...(detail?{detail}:{})}));
    };
    await qc('qc-submit');
    const use={action:'material-use',lotId:small.id,assignmentVersion:1,expectedVersion:2,materialId,amount:800,lineId:coat,qualityVersion:0};
    expect((await act(worker,{...use,commandId:randomUUID()})).status()).toBe(409);
    const reason='Пропуски защиты на носках';
    await qc('qc-return',{lines:[coat],reason,instruction:'Повторить защиту на восьми парах'});
    const rework=(await readQueue(page,number)).lots.find(l=>l.id===small.id)!;
    expect((await act(worker,{...use,qualityVersion:rework.quality.version,lineId:clean,commandId:randomUUID()})).status()).toBe(409);
    await worker.reload();await form.locator('summary').click();
    await expect(form).toContainText(reason);
    await expect(form.getByLabel('Leistung',{exact:true})).toHaveValue(coat);
    await expect(form.getByRole('option',{name:'Reinigung'})).toHaveCount(0);
    await form.getByLabel('Gesamtverbrauch der Partie (ml)').fill('8');
    const sent=worker.waitForRequest(r=>r.url().endsWith('/processing/actions')&&r.postDataJSON()?.action==='material-use');
    await form.getByRole('button',{name:'Materialverbrauch buchen'}).click();
    await expect(form).toContainText('444 ml');
    const replay=(await sent).postDataJSON();
    await data(await act(worker,replay));
    expect((await act(worker,{...replay,lineId:clean})).status()).toBe(409);
    await page.goto('/inventory');await page.locator('.inventory-tile').filter({hasText:'Mildreiniger'}).click();
    const sheet=page.getByRole('dialog');
    await expect(sheet).toContainText('Erstbearbeitung · 48 ml');await expect(sheet).toContainText('Nacharbeit · 8 ml');
    await sheet.locator('summary',{hasText:'Letzte 50 Bewegungen'}).click();
    await expect(sheet).toContainText('Imprägnierung · Nacharbeit · '+reason);
    await expect(sheet).toContainText('Position 1 · Teilpartie '+small.part);
    const rows=await data<StockEntry[]>(await act(page,{action:'stock-history',materialId}));
    expect(rows.map(r=>[r.delta,r.qualityVersion,r.serviceRu])).toEqual([[-800,rework.quality.version,'Защита'],[-4800,0,'Защита'],[50000,null,null]]);
    await sheet.screenshot({path:info.outputPath('manager-history.png')});
    await writeFile(info.outputPath('material-use.json'),JSON.stringify({engine:info.project.name,version:browser.version(),pairs:8,receivedMl:500,primaryMl:48,reworkMl:8,balanceMl:444,entries:rows.length,duplicateIgnored:true,unreturnedServiceRefused:true},null,2));
  }finally{await worker.close();}
});
