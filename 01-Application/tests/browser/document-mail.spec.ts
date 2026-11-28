import {expect,test,type Page} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {documentLetter} from '../../src/document-mail/letter';
import type {MailView} from '../../src/document-mail/contract';
import {mailText} from '../../src/document-mail/text';
import type {CardView} from '../../src/order-card/contract';
import {accessOrigin,signIn,sessionState} from '../support/access-browser';
import {acceptDeskPrices,documentApi} from '../support/document-browser';
import {command,data,post,registered} from '../support/pricing-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';

async function api(page:Page,route:string,body:object,origin=accessOrigin){
  const {session}=await sessionState(page.request,origin);
  return page.request.post(origin+'/api/'+route,{headers:{Origin:origin,'X-CSRF-Token':session?.csrfToken??''},data:body});
}
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const smtpRoot=()=>process.env.RS_DATA_ROOT!;
const inbox=async()=>(await readdir(smtpRoot())).filter(name=>name.endsWith('.eml'));
interface Message {inline:{cid:string;hash:string}[];from:string;to:string[];id:string;subject:string;html:string;text:string;attachments:{name:string;type:string;hash:string}[]}
const readMail=(file:string):Message=>JSON.parse(execFileSync('/usr/bin/python3',['tests/support/read-test-message.py',path.join(smtpRoot(),file)],{encoding:'utf8'}));
test('Reception sends the selected immutable PDF in DE and RU, reconciles delivery uncertainty and restores the history',async({page,browser},info)=>{
  test.setTimeout(180000);
  const manager=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  const mail='client@example.invalid',from='studio@example.invalid',name='Test Lea & Anton';
  const m=mailText.ru, cfg=mailText.de, results:{number:string;language:string;sha256:string}[]=[];
  try{
    await signIn(manager,'management');await signIn(worker,'processing',{navigate:false});await signIn(page,'reception');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await data(await documentApi(manager,{action:'save-issuer',version:0,name:'TEST ReSchuhe Studio',address:'Studioweg 8, Rosenheim',iban:'',taxId:''}));
    await data(await command(manager,'install-studio-list',{commandId:randomUUID(),taxConfigurationId:null}));
    const {intake,c}=await registered(page,'B2C',[{category:'Sneaker',size:'42'}]);
    const id=intake.id,view=()=>api(page,'document-mail',{action:'view',orderId:id}).then(r=>data<MailView>(r));
    await acceptDeskPrices(page,id);
    const panel=page.getByTestId('order-mail');
    await panel.getByRole('button',{name:m.open}).click();
    await expect(panel).toContainText(m.noDocs);await expect(panel).toContainText(m.notConfigured);
    const invoice=randomUUID(),paid=randomUUID(),correction=randomUUID(),card=randomUUID();
    const issue={action:'issue',orderId:id,choice:'invoice',locale:'de',version:0,amount:0,source:null,reference:'',confirmed:false,commandId:invoice};
    await data(await documentApi(page,issue));
    await panel.getByRole('button',{name:m.refresh}).click();await expect(panel).toContainText(m.noAddress);
    await data(await post(page,'customer-workspace','update-private',{id:c.accountId,expectedVersion:c.version,commandId:randomUUID(),displayName:name,email:mail}));
    await data(await api(manager,'invoice-archive',{action:'correct',invoiceId:invoice,commandId:correction,revision:0,paymentVersion:1,locale:'ru',
      reason:'Testanschrift',payer:name,address:'Musterweg 2\n83022 Rosenheim',lineId:null,lineCents:null}));
    await data(await documentApi(page,{...issue,commandId:paid,version:1,billingRevision:1,locale:'ru',choice:'paid',amount:2698,source:'bank',confirmed:true}));
    const visit=intake.items[0]!.photoVisitId!;
    const session=(await sessionState(page.request)).session!;
    const uploaded=await page.request.post(accessOrigin+'/api/passport/upload',{headers:{Origin:accessOrigin,'X-CSRF-Token':session.csrfToken,
      'Content-Type':'image/jpeg','X-Visit-Id':visit,'X-Command-Id':randomUUID(),
      'X-Photo-Details':encodeURIComponent(JSON.stringify({stage:'before',angle:'overall',caption:'TEST'}))},
      data:await readFile('tests/fixtures/passport/first-before.jpg')});
    const photo=await data<{id:string}>(uploaded);
    const cardView=await data<CardView>(await api(page,'order-card',{action:'view',orderId:id,locale:'de'}));
    await data(await api(page,'order-card',{action:'issue',orderId:id,locale:'de',version:0,photos:[photo.id],review:cardView.review,confirmed:true,commandId:card}));

    await manager.goto('/communication');
    const settings=manager.getByRole('region',{name:cfg.settings});
    await settings.getByRole('button',{name:cfg.setup}).click();
    await settings.getByLabel(cfg.address,{exact:true}).fill(from);await settings.getByLabel(cfg.host,{exact:true}).fill('127.0.0.1');
    await settings.getByLabel(cfg.port,{exact:true}).fill(process.env.RS_TEST_MAIL_PORT!);await settings.getByLabel(cfg.user,{exact:true}).fill('test-sender');
    await settings.getByLabel(cfg.password,{exact:true}).fill('incorrect-test-only');await settings.getByRole('button',{name:cfg.save}).click();
    await expect(settings.getByRole('alert')).toHaveText(cfg.badConfig);
    await settings.getByLabel(cfg.password,{exact:true}).fill('mail-test-only');await settings.getByRole('button',{name:cfg.save}).click();
    await expect(settings.getByRole('status')).toHaveText(cfg.saved);
    expect(JSON.stringify(await (await api(manager,'document-mail',{action:'sender'})).json())).not.toContain('mail-test-only');
    expect((await api(page,'document-mail',{action:'sender'})).status()).toBe(403);
    expect((await api(worker,'document-mail',{action:'view',orderId:id})).status()).toBe(403);
    await panel.getByRole('button',{name:m.refresh}).click();
    const state=await view();expect(state.documents).toHaveLength(4);expect(state.recipients).toEqual([{name,address:mail}]);
    await page.reload();
    const invoiceLink=page.getByTestId('order-documents').getByRole('article').filter({hasText:state.documents.find(d=>d.id===invoice)!.number}).getByRole('link',{name:m.newMail});
    await invoiceLink.click();await expect(panel.getByLabel(m.document,{exact:true})).toHaveValue(invoice);
    const bodies:Record<string,unknown>[]=[];
    const orderHistory=panel.getByRole('region',{name:m.history});
    for(const [docId,language] of [[invoice,'de'],[correction,'ru'],[paid,'de'],[card,'ru']] as const){
      const doc=state.documents.find(d=>d.id===docId)!;
      await panel.getByLabel(m.document,{exact:true}).selectOption(docId);await panel.getByLabel(m.language,{exact:true}).selectOption(language);
      const letter=documentLetter(language,state.recipients[0]!,intake.number!,doc);
      await expect(panel.locator('.mail-subject')).toContainText(letter.subject);
      await expect(panel.getByRole('article',{name:m.preview})).toContainText(letter.title);
      await panel.getByRole('button',{name:m.pdf}).click();const preview=panel.getByTestId('mail-pdf');
      await expect(preview.locator('canvas')).toBeVisible();const downloaded=page.waitForEvent('download');
      await preview.getByRole('link',{name:'Скачать PDF'}).click();const archived=info.outputPath(doc.number+'.pdf');
      await (await downloaded).saveAs(archived);await panel.getByRole('button',{name:m.hidePdf}).click();
      if(docId===invoice||docId===correction)await panel.locator('.mail-letter').screenshot({path:info.outputPath('letter-'+language+'.png')});
      const before=await inbox(),sent=page.waitForRequest(r=>r.url().endsWith('/api/document-mail')&&r.postDataJSON()?.action==='send');
      await panel.getByRole('button',{name:m.send,exact:true}).click();
      const body=(await sent).postDataJSON();bodies.push(body);
      const row=orderHistory.getByRole('article').filter({hasText:doc.number+'.pdf'});
      await expect(row).toContainText(m.accepted);await expect(row).toContainText(mail);
      await expect(panel.getByRole('button',{name:m.resend})).toBeDisabled();
      const files=(await inbox()).filter(f=>!before.includes(f));expect(files).toHaveLength(1);
      const message=readMail(files[0]!),sha256=hash(await readFile(archived));
      expect(message.inline).toEqual([{cid:'<studio-mark@reschuhe.de>',hash:hash(await readFile('public/brand/reschuhe-mail-mark.png'))}]);
      expect(message.attachments).toEqual([{name:doc.number+'.pdf',type:'application/pdf',hash:sha256}]);
      expect(message).toMatchObject({from,to:[mail],subject:letter.subject});expect(message.id).toContain(body.commandId);
      expect(message.html).toContain('lang="'+language+'"');expect(message.html).toContain('Lea &amp; Anton');
      for(const paragraph of letter.paragraphs)expect(message.text).toContain(paragraph);
      expect(message.html).not.toContain('https://');
      results.push({number:doc.number,language,sha256});
    }
    // The same request and a competing stale browser tab cannot produce a fifth message.
    await expect(await api(page,'document-mail',bodies[0]!)).toBeOK();
    expect((await api(page,'document-mail',{...bodies[0],commandId:randomUUID()})).status()).toBe(409);
    expect((await api(page,'document-mail',{...bodies[0],orderId:randomUUID(),commandId:randomUUID()})).status()).toBe(409);
    expect((await api(page,'document-mail',{...bodies[0],recipient:'another@example.invalid',commandId:randomUUID()})).status()).toBe(409);
    expect(await inbox()).toHaveLength(4);
    await data(await post(page,'passport','privacy',{action:'open',visitId:visit,commandId:randomUUID()}));
    const blockedCard=await api(page,'document-mail',{...bodies[3],previous:bodies[3]!.commandId,commandId:randomUUID()});
    expect(blockedCard.status()).toBe(409);expect((await blockedCard.json()).error).toBe('NOT_AVAILABLE');
    expect((await view()).history).toHaveLength(4);expect(await inbox()).toHaveLength(4);
    // A definite rejection allows an intentional retry. A lost final acknowledgement blocks it.
    const control=path.join(smtpRoot(),'mail-mode');
    const attempt=async(previous:string)=>{const commandId=randomUUID();
      await data(await api(page,'document-mail',{...bodies[0],previous,commandId}));return commandId;};
    await writeFile(control,'reject');
    const parallel=[randomUUID(),randomUUID()];
    const replies=await Promise.all(parallel.map(commandId=>api(page,'document-mail',{...bodies[0],previous:bodies[0]!.commandId,commandId})));
    expect(replies.map(reply=>reply.status()).sort()).toEqual([200,409]);
    const rejected=parallel[replies.findIndex(reply=>reply.status()===200)]!;
    expect((await view()).history[0]!.status).toBe('failed');expect(await inbox()).toHaveLength(4);
    await writeFile(control,'drop');const uncertain=await attempt(rejected);
    expect((await view()).history[0]!.status).toBe('unknown');
    expect((await api(page,'document-mail',{...bodies[0],previous:uncertain,commandId:randomUUID()})).status()).toBe(409);
    expect((await api(page,'document-mail',{action:'reconcile',id:uncertain,orderId:id,accepted:true})).status()).toBe(403);
    await data(await api(manager,'document-mail',{action:'reconcile',id:uncertain,orderId:id,accepted:true}));
    const wanted=(await view()).history;expect(wanted).toHaveLength(6);expect(wanted[0]!.status).toBe('checkedAccepted');
    await page.reload();await panel.getByRole('button',{name:m.open}).click();await expect(orderHistory.getByRole('article')).toHaveCount(6);
    await orderHistory.screenshot({path:info.outputPath('history.png'),animations:'disabled'});
    await page.setViewportSize({width:390,height:844});
    expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
    const backup=await takeAtelierBackup();const restored=await openRestoredAtelier(browser,backup);
    try{const other=await restored.page();await restored.login(other,'reception');
      const copy=await data<MailView>(await api(other,'document-mail',{action:'view',orderId:id},restored.origin));
      expect(copy.history).toEqual(wanted);expect(copy.sender).toBeNull();expect(await inbox()).toHaveLength(5);
    }finally{await restored.close();}
    await writeFile(info.outputPath('evidence.json'),JSON.stringify({browser:info.project.name,results,historyAfterRestore:wanted.length,replayMessages:0,uncertainRetryBlocked:true},null,2));
  }finally{await manager.close();await worker.close();}
});
