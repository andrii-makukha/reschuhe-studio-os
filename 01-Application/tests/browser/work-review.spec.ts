import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import type { QueuePage, TreatmentFact } from '../../src/processing/queue-contract';
import { accessOrigin, signIn } from '../support/access-browser';
import { startTestShift } from '../support/shift-browser';
import { acceptInput, add, command, createDraft, data, post, price, registered, service, tax } from '../support/pricing-browser';

const actions=(p:Page,body:Record<string,unknown>)=>post(p,'processing','actions',body);
test('F49: a material risk locks the pair until a separate supervisor releases it; waiting is excluded',async({page,browser},info)=>{
  test.setTimeout(90000);
  await signIn(page,'management',{navigate:false});
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(worker,'processing',{navigate:false});
    await startTestShift(worker);
    const {intake}=await registered(page,'B2C',[{},{}]);
    const taxId=(await tax(page)).receipt.entityId;
    let draft=await createDraft(page,intake);
    for(const name of ['Reinigung','Schutz']){
      const s=await service(page,{nameDe:name}),p=await price(page,s.receipt.entityId,taxId);
      for(const i of intake.items)draft=await add(page,intake.id,draft.version,i.id,s.receipt.entityId,p.entityId);
    }
    await data(await command(page,'accept-pricing',await acceptInput(page,intake.id)));
    const queue=(p:Page)=>post(p,'processing','queue',{query:intake.number}).then(r=>data<QueuePage>(r));
    const [lot,other]=(await queue(page)).lots;
    for(const pair of [lot!,other!])await data(await actions(worker,{action:'claim',lotId:pair.id,expectedVersion:0,commandId:randomUUID()}));
    const line=lot!.services[0]!.lineId;
    const card=(p:Page)=>p.locator('[data-lot-id="'+lot!.id+'"]');
    const operation=card(worker).locator('[data-line-id="'+line+'"]');
    for(const p of [worker,page]){
      await p.goto('/processing');
      await p.getByRole('button',{name:de.russianLanguage,exact:true}).click();
      await p.getByLabel(ru.queueSearch).fill(intake.number!);
      await p.getByLabel(ru.queueSearch).press('Enter');
    }
    await page.getByLabel(ru.workflow,{exact:true}).selectOption('review-stop');
    await operation.getByRole('button',{name:ru.workStart,exact:true}).click();
    const stop=async(reason:string)=>{
      await operation.getByRole('button',{name:ru.reviewStop,exact:true}).click();
      const dialog=worker.getByRole('dialog');
      await expect(dialog.getByRole('button',{name:ru.qConfirm})).toBeDisabled();
      await dialog.getByLabel(ru.reviewReason).fill(reason);
      await dialog.getByRole('button',{name:ru.qConfirm}).click();
      await expect(operation.getByRole('button',{name:ru.workResume})).toBeDisabled();
      await expect(card(page)).toContainText(reason,{timeout:12000});
    };
    const decide=async(label:string,note:string,input:string)=>{
      await card(page).getByRole('button',{name:label,exact:true}).click();
      const dialog=page.getByRole('dialog');
      await expect(dialog.getByRole('button',{name:ru.qConfirm})).toBeDisabled();
      await dialog.getByLabel(input).fill(note);
      await dialog.getByRole('button',{name:ru.qConfirm}).click();
    };
    const reason='Краситель переходит на салфетку';
    await stop(reason);
    await worker.reload();
    await expect(operation.getByRole('button',{name:ru.workResume})).toBeDisabled();
    await expect(card(worker).getByRole('button',{name:ru.reviewRelease,exact:true})).toHaveCount(0);
    const initial=(await queue(worker)).lots.find(i=>i.id===lot!.id)!;
    const attempted=async(action:string,lineId:string,expectedVersion:number)=>{
      const response=await actions(worker,{action,lotId:lot!.id,lineId,expectedVersion,assignmentVersion:1,commandId:randomUUID()});
      expect(response.status()).toBe(409);
      expect((await response.json()).error).toBe('REVIEW_REQUIRED');
    };
    await attempted('resume',line,2);
    await attempted('finish',line,2);
    await attempted('start',lot!.services[1]!.lineId,0);
    const decision={action:'decide-stop',lotId:lot!.id,reviewId:initial.review!.id,decision:'release',note:'Kontrolliert',commandId:randomUUID()};
    expect((await actions(worker,decision)).status()).toBe(403);
    const otherCommand={lotId:other!.id,lineId:other!.services[0]!.lineId,assignmentVersion:1};
    await data(await actions(worker,{...otherCommand,action:'start',expectedVersion:0,commandId:randomUUID()}));
    await data(await actions(worker,{...otherCommand,action:'pause',reason:'Unterbrechung',expectedVersion:1,commandId:randomUUID()}));
    await card(page).getByRole('region',{name:ru.reviewTitle}).screenshot({path:info.outputPath('supervisor.png')});
    await decide(ru.reviewAskClient,'Согласовать пробу на внутреннем шве.',ru.reviewClientQuestion);
    await expect(card(worker)).toContainText(ru.reviewClient,{timeout:12000});
    await attempted('resume',line,2);
    expect((await actions(page,decision)).status()).toBe(409);
    await expect(operation.getByRole('button',{name:ru.workResume})).toBeDisabled();
    await card(worker).screenshot({path:info.outputPath('worker-wait.png')});
    const instruction='Клиент согласился по телефону. Начать с внутреннего шва.';
    await decide(ru.reviewConsent,instruction,ru.reviewConsentNote);
    await expect(card(worker)).toContainText(instruction,{timeout:12000});
    await expect(operation.getByRole('button',{name:ru.workResume})).toBeEnabled();
    const released=(await queue(worker)).lots.find(i=>i.id===lot!.id)!;
    expect(released.treatments[line]!.workers).toEqual(initial.treatments[line]!.workers);
    await operation.getByRole('button',{name:ru.workResume}).click();
    await stop('Осмотреть кант после пробы');
    await decide(ru.reviewRelease,'Продолжить сухой щёткой.',ru.reviewInstruction);
    await expect(operation.getByRole('button',{name:ru.workResume})).toBeEnabled({timeout:12000});
    await operation.getByRole('button',{name:ru.workResume}).click();
    await operation.getByRole('button',{name:ru.workFinish}).click();
    await worker.getByRole('dialog').getByRole('button',{name:ru.qConfirm}).click();
    await expect(operation).toContainText(ru.workFinished);
    const facts=(await data<TreatmentFact[]>(await actions(worker,{action:'work-history',lotId:lot!.id,lineId:line}))).reverse();
    expect(facts.map(f=>f.action)).toEqual(['start','pause','resume','pause','resume','finish']);
    expect(facts.filter(f=>f.review).map(f=>f.review!.map(s=>s.kind))).toEqual([['stopped','await-client','release'],['stopped','release']]);
    const total=facts[5]!.at-facts[0]!.at;
    const waiting=facts[2]!.at-facts[1]!.at+facts[4]!.at-facts[3]!.at;
    const credited=facts.reduce((sum,f)=>sum+f.creditMs,0);
    expect(waiting).toBeGreaterThan(0);
    expect(credited).toBe(total-waiting);
    const final=(await queue(worker)).lots.find(i=>i.id===lot!.id)!;
    expect(final.treatments[line]!.workers[0]!.closedMs).toBe(credited);
    await writeFile(info.outputPath('review.json'),JSON.stringify({engine:info.project.name,order:intake.number,asset:lot!.assetNumber,creditedMs:credited,waitingMs:waiting,elapsedMs:total,decisions:facts.flatMap(f=>f.review?.map(s=>s.kind)??[]),blockedActions:['resume','finish','start-other-service'],workerDecisionStatus:403},null,2));
  }finally{await worker.close();}
});
