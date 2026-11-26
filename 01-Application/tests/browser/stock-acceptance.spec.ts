import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {accessFixture,accessOrigin,signIn} from '../support/access-browser';
import {act,readQueue} from '../support/pickup-browser';
import {acceptInput,add,command,createDraft,data,price,registered,service,tax} from '../support/pricing-browser';
import {startTestShift,today} from '../support/shift-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import type {InventoryView} from '../../src/inventory/profile';
import type {StockEntry} from '../../src/inventory/materials';
import type {EquipmentIncident} from '../../src/inventory/equipment';
import type {QualityFact,QueuePage} from '../../src/processing/queue-contract';

test('one eight-pair lot reconciles receipt, rework, inventory and dryer repair after restore',async({page:manager,browser},info)=>{
  test.setTimeout(120000);
  const worker=await browser.newPage({baseURL:accessOrigin});
  const inventory=(p:Page)=>act(p,{action:'inventory-view'}).then(r=>data<InventoryView>(r));
  const label='TEST Imprägniermittel 500',fault='TEST Ventilator stoppt',repair='TEST Ventilator geprüft und freigegeben';
  const returnReason='TEST Schutz am Vorderblatt ungleichmäßig',countNote='TEST Fehlmenge am Lagerplatz';
  const dialog=manager.getByRole('dialog');
  try{
    await signIn(manager,'management',{navigate:false});await signIn(worker,'processing',{navigate:false});
    const {intake}=await registered(manager,'B2B',[{mode:'group',quantity:30,category:'TEST Sportschuhe'}]);
    const order=intake.number!,vat=await tax(manager);
    let draft=await createDraft(manager,intake);
    for(const [nameDe,nameRu] of [['Reinigung','Чистка'],['Imprägnierung','Защита']]){
      const svc=await service(manager,{nameDe,nameRu});
      const rate=await price(manager,svc.receipt.entityId,vat.receipt.entityId,{kind:'B2B'});
      draft=await add(manager,intake.id,draft.version,intake.items[0]!.id,svc.receipt.entityId,rate.entityId);
    }
    await data(await command(manager,'accept-pricing',await acceptInput(manager,intake.id)));
    const root=(await readQueue(manager,order)).lots[0]!;
    await data(await act(manager,{action:'split',lotId:root.id,expectedVersion:0,first:22,second:8,commandId:randomUUID()}));
    const small=(await readQueue(manager,order)).lots.find(l=>l.quantity===8)!;
    const coat=small.services.find(s=>s.nameRu==='Защита')!.lineId;
    const clean=small.services.find(s=>s.nameRu==='Чистка')!.lineId;
    await startTestShift(worker);
    await data(await act(worker,{action:'claim',lotId:small.id,expectedVersion:0,commandId:randomUUID()}));

    await manager.goto('/inventory');await manager.locator('summary',{hasText:'Eigenes Material'}).click();
    await manager.getByLabel('Materialname').fill(label);
    await manager.getByLabel('Füllmenge je Flasche (ml)').fill('500');
    await manager.getByRole('button',{name:'Material anlegen'}).click();
    await manager.locator('.inventory-tile').filter({hasText:label}).click();
    await dialog.getByLabel('Anzahl Flaschen').fill('1');
    await dialog.getByLabel('Nettopreis je Flasche (€)').fill('12,50');
    await dialog.getByRole('button',{name:'Wareneingang buchen'}).click();
    await expect(dialog).toContainText('500 ml');
    await expect.poll(async()=>(await inventory(manager)).cards.find(c=>c.name===label)?.balance).toBe(50000);
    const initial=await inventory(manager),materialId=initial.cards.find(c=>c.name===label)!.id;
    const box=initial.places.find(p=>p.name==='Bieffe Dry Box')!;
    expect(box).toMatchObject({capacity:12,busy:false,outOfOrder:false});

    const lot=()=>readQueue(manager,order).then(board=>board.lots.find(l=>l.id===small.id)!);
    const masterAction=(action:string,extra:Record<string,unknown>)=>act(worker,{action,lotId:small.id,assignmentVersion:1,commandId:randomUUID(),...extra});
    const usage=worker.locator('[data-lot-id="'+small.id+'"] .stock-use');
    async function bookUsage(ml:string,visibleBalance:string){
      await worker.goto('/processing');await usage.locator('summary').click();
      await usage.getByLabel('Leistung',{exact:true}).selectOption(coat);
      await usage.getByLabel('Gesamtverbrauch der Partie (ml)').fill(ml);
      await usage.getByRole('button',{name:'Materialverbrauch buchen'}).click();
      await expect(usage).toContainText(visibleBalance);
    }
    async function completeService(lineId:string,startVersion:number){
      await data(await masterAction('start',{lineId,expectedVersion:startVersion}));
      await data(await masterAction('finish',{lineId,expectedVersion:startVersion+1}));
    }
    async function quality(p:Page,action:string,detail?:object){
      const current=await lot();
      await data(await act(p,{action,lotId:small.id,commandId:randomUUID(),expectedVersion:current.quality.version,
        assignmentVersion:current.version,scopeKey:current.quality.scopeKey,...(detail?{detail}:{})}));
    }
    await bookUsage('48','452 ml');await completeService(clean,0);await completeService(coat,0);

    const manualBeforeDrying=(await today(worker)).day.orderMs;
    const dry=(action:string,expectedVersion:number)=>masterAction(action,{placeId:box.id,expectedVersion});
    await data(await dry('dry-start',0));
    async function openDryer(p:Page){
      await p.goto('/inventory');await p.getByRole('button',{name:'Inventar',exact:true}).click();
      await p.getByRole('button',{name:/Bieffe Dry Box/}).click();
    }
    await openDryer(worker);
    const workerDialog=worker.getByRole('dialog');
    await workerDialog.locator('summary',{hasText:'Störung melden'}).click();
    await workerDialog.getByLabel('Was ist defekt?').fill(fault);
    await workerDialog.getByLabel('Verantwortlich').selectOption(accessFixture('management').id);
    await workerDialog.getByRole('button',{name:'Meldung speichern'}).click();
    await expect(workerDialog).toContainText('Außer Betrieb');
    await expect(workerDialog).toContainText('8 / 12');
    await data(await dry('dry-end',1));
    const denied=await dry('dry-start',2);
    expect(denied.status()).toBe(409);expect((await denied.json()).error).toBe('EQUIPMENT_FAULT');
    await openDryer(manager);
    await expect(dialog).toContainText(fault);await dialog.getByLabel('Was wurde repariert oder geprüft?').fill(repair);
    await dialog.getByRole('button',{name:'Reparatur abschließen'}).click();
    await expect(dialog).toContainText('Betriebsbereit');
    await data(await dry('dry-start',2));await data(await dry('dry-end',3));
    expect((await today(worker)).day.orderMs).toBe(manualBeforeDrying);

    await quality(worker,'qc-submit');
    await quality(manager,'qc-return',{lines:[coat],reason:returnReason,instruction:'TEST Schutz an acht Paaren erneuern'});
    expect((await lot()).quality.task?.lines).toEqual([coat]);
    await bookUsage('8','444 ml');
    await expect(usage).toContainText(returnReason);
    await expect(usage.getByRole('option',{name:'Reinigung'})).toHaveCount(0);
    await completeService(coat,2);await quality(worker,'qc-submit');await quality(manager,'qc-pass');

    await manager.goto('/inventory');await manager.locator('.inventory-tile').filter({hasText:label}).click();
    await dialog.getByRole('button',{name:'Bestand zählen'}).click();
    const count=dialog.getByRole('form',{name:'Inventur'});
    await expect(count).toContainText('Buchbestand · 444 ml');
    await count.getByLabel('Gezählter Bestand (ml)').fill('441');
    await count.getByLabel('Grund',{exact:true}).selectOption('shortage');await count.getByLabel('Erläuterung').fill(countNote);
    await count.getByRole('button',{name:'Zählung bestätigen'}).click();
    await expect(dialog.getByRole('button',{name:'Bestand zählen'})).toBeVisible();
    await dialog.locator('summary',{hasText:'Letzte 50 Bewegungen'}).click();
    await expect(dialog).toContainText('Buchbestand · 444 ml → 441 ml');
    await expect(dialog).toContainText(returnReason);
    await dialog.screenshot({path:info.outputPath('material-ledger.png')});

    const getStock={action:'stock-history',materialId},getRepairs={action:'equipment-history',itemId:box.id},getQuality={action:'qc-history',lotId:small.id};
    const ledger=await data<StockEntry[]>(await act(manager,getStock));
    const equipment=await data<{items:EquipmentIncident[]}>(await act(manager,getRepairs));
    const qualityLedger=await data<QualityFact[]>(await act(manager,getQuality));
    const finished=await inventory(manager),head=finished.cards.find(c=>c.id===materialId)!;
    expect(head).toMatchObject({received:50000,initialUse:4800,reworkUse:800,used:5600,adjustment:-300,balance:44100,version:4});
    expect(ledger.map(r=>r.delta)).toEqual([-300,-800,-4800,50000]);
    expect(ledger.reduce((total,r)=>total+r.delta,0)).toBe(head.balance);
    expect(ledger[0]).toMatchObject({countReason:'shortage',countNote,counted:44100});
    for(const row of ledger.slice(1,3))expect(row).toMatchObject({serviceRu:'Защита',orderNumber:order,part:small.part,pairs:8});
    expect(ledger[1]?.returnReason).toBe(returnReason);expect(ledger[2]?.qualityVersion).toBe(0);
    expect(ledger[3]).toMatchObject({bottles:1,cents:1250});
    expect(equipment.items).toHaveLength(1);
    expect(equipment.items[0]).toMatchObject({reason:fault,repair,responsible:'TEST management',reporter:'TEST processing',repairedBy:'TEST management'});
    expect(equipment.items[0]!.ended).toBeGreaterThan(equipment.items[0]!.started);
    expect(qualityLedger.map(q=>q.kind)).toEqual(['qc-pass','qc-submit','qc-return','qc-submit']);
    expect(finished.places.find(p=>p.id===box.id)).toMatchObject({busy:false,loaded:0,outOfOrder:false});
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const viewer=await restored.page();await restored.login(viewer,'management');
      const read=<T,>(body:Record<string,unknown>)=>restored.read<T>(viewer,'processing','actions',body);
      expect(await read<StockEntry[]>(getStock)).toEqual(ledger);
      expect(await read<{items:EquipmentIncident[]}>(getRepairs)).toEqual(equipment);
      expect(await read<QualityFact[]>(getQuality)).toEqual(qualityLedger);
      const view=await read<InventoryView>({action:'inventory-view'});
      expect(view.cards.find(c=>c.id===materialId)).toEqual(head);expect(view.places).toEqual(finished.places);
      const board=await restored.read<QueuePage>(viewer,'processing','queue',{query:order});
      expect(board.lots.find(l=>l.quantity===22)).toMatchObject({version:0,quality:{stage:'working'},treatments:{}});
      expect(board.lots.find(l=>l.id===small.id)).toMatchObject({quantity:8,quality:{stage:'ready'},drying:{version:4}});
    }finally{await restored.close();}
    await writeFile(info.outputPath('acceptance.json'),JSON.stringify({engine:info.project.name,version:browser.version(),batchPairs:30,workedPairs:8,otherPairs:22,
      receivedMl:head.received/100,primaryMl:head.initialUse/100,reworkMl:head.reworkUse/100,shelfAdjustmentMl:head.adjustment/100,finalMl:head.balance/100,
      stockLedger:ledger,repairs:equipment.items,quality:qualityLedger.map(q=>q.kind),whileBroken:denied.status(),dryerTimeChargedToMasterMs:0,restoredLedgersMatch:true},null,2)+'\n');
  }finally{await worker.close();}
});
