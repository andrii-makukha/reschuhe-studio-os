import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {CustomerKind} from '../../src/customer-workspace/customer-contract';
import type {MailView} from '../../src/document-mail/contract';
import {mailText} from '../../src/document-mail/text';
import {accessOrigin,signIn,sessionState} from '../support/access-browser';
import {agree,data,post,price,registered,service,tax} from '../support/pricing-browser';
import {documentApi} from '../support/document-browser';
import {markReady,readQueue} from '../support/pickup-browser';

const boxes={B2C:{address:'private@example.invalid',username:'test-private',password:'private-test-only'},
  B2B:{address:'clubs@example.invalid',username:'test-business',password:'business-test-only'}};
const root=()=>process.env.RS_DATA_ROOT!;
const files=async()=>(await readdir(root())).filter(name=>name.endsWith('.eml'));
const message=(file:string)=>JSON.parse(execFileSync('/usr/bin/python3',['tests/support/read-test-message.py',path.join(root(),file)],{encoding:'utf8'})) as {
  subject:string;from:string;to:string[];text:string;attachments:{name:string}[];
};
async function api(page:Page,input:object){
  const session=(await sessionState(page.request)).session!;
  return page.request.post(accessOrigin+'/api/document-mail',{headers:{Origin:accessOrigin,'X-CSRF-Token':session.csrfToken},data:input});
}
const view=(page:Page,orderId:string)=>api(page,{action:'view',orderId}).then(r=>data<MailView>(r));
test('Separate B2C and B2B mailboxes, deliveries, no fallback and an auditable manager-only self-check',async({page,browser},info)=>{
  test.setTimeout(180000);
  const reception=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  const de=mailText.de,proof=[];
  try{
    await signIn(page,'management');await signIn(reception,'reception');await signIn(worker,'processing',{navigate:false});
    const privateOrder=await registered(reception,'B2C',[{}]),club=await registered(reception,'B2B',[{mode:'group',quantity:2}]);
    const customerEmail='client-club@example.invalid',name='TEST Verein Versand';
    await data(await post(reception,'customer-workspace','update-organization',{id:club.c.accountId,expectedVersion:club.c.version,
      commandId:randomUUID(),displayName:name,email:customerEmail,address:{street:'Testweg',houseNumber:'8',postalCode:'83022',city:'Rosenheim',countryCode:'DE'}}));
    async function configure(channel:CustomerKind) {
      await page.goto('/communication');
      const card=page.getByRole('region',{name:de[channel]});
      await card.getByRole('button',{name:de.setup}).click();
      await card.getByLabel(de.address,{exact:true}).fill(boxes[channel].address);
      await card.getByLabel(de.host,{exact:true}).fill('127.0.0.1');
      await card.getByLabel(de.port,{exact:true}).fill(process.env.RS_TEST_MAIL_PORT!);
      await card.getByLabel(de.user,{exact:true}).fill(boxes[channel].username);
      await card.getByLabel(de.password,{exact:true}).fill(boxes[channel].password);
      await card.getByRole('button',{name:de.save}).click();
      await expect(card.getByRole('status')).toHaveText(de.saved);
    }
    await configure('B2C');
    const id=club.intake.id,clubNo=club.intake.number!;
    expect((await view(reception,id)).sender).toBeNull();
    const wrong={action:'check-mailbox',orderId:id,previous:null,locale:'de',commandId:randomUUID(),sender:boxes.B2C.address};
    expect((await api(page,wrong)).status()).toBe(409);
    expect((await api(reception,wrong)).status()).toBe(403);
    const duplicate=await api(page,{action:'save-sender',channel:'B2B',previous:null,...boxes.B2C,address:boxes.B2C.address.toUpperCase(),
      host:'127.0.0.1',port:Number(process.env.RS_TEST_MAIL_PORT)});
    expect((await duplicate.json()).error).toBe('MAIL_ADDRESS_IN_USE');
    const svc=await service(page),rule=await tax(page),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
    await agree(page,club.intake,svc.receipt.entityId,rate.entityId);
    await markReady(page,worker,clubNo,(await readQueue(page,clubNo)).lots[0]!);
    await expect.poll(()=>{
      const db=new Database(path.join(root(),'Database','reschuhe-studio.sqlite'),{readonly:true});
      try{return db.prepare('SELECT queued FROM pickup_notice_orders WHERE order_id=?').pluck().get(id);}
      finally{db.close();}
    }).toBe(0);
    expect((await view(page,id)).history).toEqual([]);expect(await files()).toHaveLength(0);
    await configure('B2B');
    await page.screenshot({path:info.outputPath('settings.png'),animations:'disabled'});
    for(const [channel,order,language] of [['B2B',club.intake,'de'],['B2C',privateOrder.intake,'ru']] as const){
      if(language==='ru')await page.getByRole('button',{name:'Русский',exact:true}).click();
      const m=mailText[language],from=boxes[channel].address;
      await page.goto('/communication');
      await page.getByRole('region',{name:m[channel]}).getByRole('link',{name:m.channelOrders}).click();
      await expect(page.getByRole('heading',{name:new RegExp(channel)})).toBeVisible();
      await expect(page.getByRole('link',{name:order.number!,exact:true})).toBeVisible();
      await expect(page.getByRole('link',{name:channel==='B2C'?clubNo:privateOrder.intake.number!,exact:true})).toHaveCount(0);
      await page.getByRole('link',{name:order.number!,exact:true}).click();
      const panel=page.getByTestId('order-mail');await panel.getByRole('button',{name:m.open}).click();
      await expect(panel).toContainText(from);const check=panel.getByTestId('mailbox-check');await check.locator('summary').click();
      const old=await files();
      const sent=page.waitForRequest(r=>r.url().endsWith('/api/document-mail')&&r.postDataJSON()?.action==='check-mailbox');
      await check.getByRole('button',{name:m.checkButton}).click();
      const payload=(await sent).postDataJSON(),history=panel.getByRole('region',{name:m.history});
      await expect(history).toContainText(m.accepted);await expect(history).toContainText(from);
      const newFiles=(await files()).filter(n=>!old.includes(n));expect(newFiles).toHaveLength(1);
      const mime=message(newFiles[0]!),state=await view(page,order.id),row=state.history[0]!;
      expect(state.channel).toBe(channel);expect(row.kind).toBe('check');
      expect(mime.from).toBe(from);expect(mime.to).toEqual([from]);expect(mime.subject).toBe(row.subject);
      expect(mime.text.replaceAll('\r\n','\n').trim()).toBe(row.bodyText?.trim());expect(mime.attachments).toEqual([]);
      expect(row.bodyText).not.toContain(name);expect(row.bodyText).not.toContain(customerEmail);
      expect(mime.subject).toContain(order.number!);expect(row.locale).toBe(language);
      await expect(check.getByRole('button',{name:m.checkButton})).toBeDisabled();
      expect((await api(page,payload)).status()).toBe(200);
      expect((await api(page,{...payload,commandId:randomUUID()})).status()).toBe(409);
      expect((await api(page,{...payload,commandId:randomUUID(),recipient:customerEmail})).status()).toBe(400);
      expect((await files()).length).toBe(old.length+1);
      await history.getByText(m.savedText).click();await history.screenshot({path:info.outputPath(channel+'.png'),animations:'disabled'});
      proof.push({channel,language,from,recipient:mime.to[0],subject:mime.subject,exactText:true,replayMessages:0});
    }
    await data(await documentApi(page,{action:'save-issuer',version:0,name:'TEST Studio',address:'Testweg 8, Rosenheim',iban:'',taxId:'TEST-Steuernummer'}));
    const invoice=randomUUID();
    await data(await documentApi(reception,{action:'issue',orderId:id,choice:'invoice',locale:'de',version:0,amount:0,source:null,reference:'',confirmed:false,commandId:invoice}));
    const body={action:'send',orderId:id,documentId:invoice,locale:'de',recipient:customerEmail,name,sender:boxes.B2C.address,previous:null,commandId:randomUUID()};
    expect((await api(reception,body)).status()).toBe(409);
    const prior=await files();
    await data(await api(reception,{...body,sender:boxes.B2B.address}));
    const received=(await files()).filter(n=>!prior.includes(n));expect(received).toHaveLength(1);
    const pdf=message(received[0]!);expect(pdf.from).toBe(boxes.B2B.address);expect(pdf.to).toEqual([customerEmail]);expect(pdf.attachments).toHaveLength(1);
    const archive=(await view(reception,id)).history;expect(archive.find(item=>item.documentId===invoice)?.subject).toBe(pdf.subject);
    await writeFile(info.outputPath('verified.json'),JSON.stringify({engine:info.project.name,version:browser.version(),proof,businessPdf:true,missingChannelMessages:0}));
  }finally{await reception.close();await worker.close();}
});
