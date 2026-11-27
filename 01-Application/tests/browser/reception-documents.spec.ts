import { test, expect, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { accessOrigin, sessionState, signIn } from '../support/access-browser';
import { openRestoredAtelier, takeAtelierBackup } from '../support/restored-atelier';
import { command, data, registered } from '../support/pricing-browser';
import { documentMoney, type DocumentView } from '../../src/reception-documents/contract';
import { documentText } from '../../src/reception-documents/text';

const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const plain=(s:string)=>s.replace(/\s+/gu,' ').trim();
async function api(page:Page,body:object,pdf=false,origin=accessOrigin) {
  const session=(await sessionState(page.request,origin)).session!;
  return page.request.post(origin+'/api/reception-documents'+(pdf?'/pdf':''),{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:body});
}
async function accepted(page:Page) {
  const {intake}=await registered(page,'B2C',[{category:'Sneaker',size:'42'}]);
  await page.goto('/orders/'+intake.id);await page.getByTestId('pricing-create-draft').click();
  const rates=page.getByRole('region',{name:'Подбор услуг'});
  for(const label of [/M · Низкая обувь/,/Защитная пропитка/])await rates.getByRole('checkbox',{name:label}).check();
  await rates.getByRole('button',{name:/Добавить выбранные услуги/}).click();
  await page.getByTestId('pricing-review').click();
  const review=page.getByTestId('pricing-review-panel');
  await review.getByRole('button',{name:'Клиент из заказа · согласование на стойке'}).click();
  await review.getByTestId('pricing-agreement-confirmed').check();await review.getByTestId('pricing-accept').click();
  await expect(page.getByTestId('pricing-accepted')).toContainText(/26,98/);
  await page.getByRole('link',{name:'Документ клиенту ↓'}).click();
  return intake;
}
test('Reception reconciles the three payment states and their archived PDFs against the accepted order',async({page,browser},info)=>{
  test.setTimeout(165000);
  const manager=await browser.newPage({baseURL:accessOrigin}), worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(manager,'management'); await manager.goto('/settings');
    await manager.getByRole('banner').getByRole('button',{name:'Русский',exact:true}).click();
    const settings=manager.locator('#document-issuer');await settings.locator('summary').click();
    await settings.getByLabel('Полное юридическое имя').fill('Musterstudio GmbH');
    await settings.getByLabel('Полный адрес студии').fill('Musterweg 8, 83022 Rosenheim');
    await settings.getByRole('button',{name:'Сохранить реквизиты'}).click();
    await expect(settings.getByRole('status')).toHaveText('Реквизиты сохранены');
    await expect(await command(manager,'install-studio-list',{commandId:randomUUID(),taxConfigurationId:null})).toBeOK();
    await signIn(page,'reception');await page.getByRole('button',{name:'Русский',exact:true}).click();
    await signIn(worker,'processing',{navigate:false});
    const evidence=[];
    const archived:{orderId:string;id:string;sha:string}[]=[];
    for(const [choice,delta,paid,due] of [['invoice',0,0,2698],['paid',2698,2698,0],['advance',1000,1000,1698]] as const) {
      const order=await accepted(page),panel=page.getByTestId('order-documents');
      const language=info.project.name==='chromium'?'ru':'de', copy=documentText[language];
      await panel.getByRole('radio',{name:documentText.ru[choice==='invoice'?'unpaid':choice],exact:true}).check();
      await panel.getByLabel('Язык документа').selectOption(language);
      if(choice!=='invoice') {
        await expect(panel.getByRole('button',{name:'Сохранить документ'})).toBeDisabled();
        if(choice==='advance') await panel.getByLabel('Полученная сумма (€)').fill('10,00');
        await panel.getByLabel('Чем подтверждена оплата').selectOption(choice==='paid'?'till':'bank');
        await panel.getByLabel('Номер операции (если есть)').fill('TEST-'+choice);
        await panel.getByLabel('Я сверил поступление денег.').check();
      }
      const submitted=page.waitForRequest(req=>req.url().endsWith('/api/reception-documents') && req.postDataJSON()?.action==='issue');
      await panel.getByRole('button',{name:'Сохранить документ'}).click();
      const payload=(await submitted).postDataJSON();
      await expect(panel.getByRole('status')).toHaveText('Документ сохранён');
      await page.reload();
      await expect(panel.locator('.doc-amounts dd')).toHaveText([2698,paid,due].map(n=>documentMoney(n,'ru')));
      const view=await data<DocumentView>(await api(page,{action:'view',orderId:order.id})),entry=view.history[0]!;
      expect(view.history).toHaveLength(1);
      expect(entry).toMatchObject({kind:choice==='paid'?'confirmation':'invoice',locale:language,paidCents:paid,dueCents:due,amountCents:delta});
      await expect(panel).toContainText(entry.number);
      await expect(page.getByTestId('pricing-accepted')).toContainText(/22,67/);
      await expect(page.getByTestId('pricing-accepted')).toContainText(/4,31/);
      const onFile=page.waitForEvent('download');await panel.getByRole('button',{name:'Скачать PDF'}).click();
      const file=await onFile;expect(file.suggestedFilename()).toBe(entry.number+'.pdf');
      const pdfPath=info.outputPath(choice+'.pdf');await file.saveAs(pdfPath);
      const pdf=await readFile(pdfPath);
      const pages=JSON.parse(execFileSync('/usr/bin/swift',['tests/support/read-timesheet-pdf.swift',pdfPath],{encoding:'utf8'})) as string[];
      expect(pages).toHaveLength(1);const printed=plain(pages[0]!);
      for(const snippet of [copy[entry.kind],entry.number,order.number!,entry.payer,'Musterstudio GmbH','Musterweg 8',order.customer.number,
        language==='de'?'M · Niedrige Schuhe':'M · Низкая обувь',language==='de'?'Imprägnierung / Schutz':'Защитная пропитка',
        documentMoney(1999,language),documentMoney(699,language),copy.net+' '+documentMoney(2267,language),
        copy.vat+' 19 % '+documentMoney(431,language),copy.gross+' '+documentMoney(2698,language),
        copy.received+' '+documentMoney(paid,language),copy.due+' '+documentMoney(due,language)]) expect(printed).toContain(plain(snippet));
      if (delta>0)for(const value of [entry.employee,copy[entry.source!],documentMoney(delta,language)])expect(printed).toContain(plain(value));
      if (due===0) {expect(printed).toContain(copy.settledNote);expect(printed).not.toContain(copy.invoiceNote);}
      else expect(printed).toContain(copy.invoiceNote);
      const repeated=await api(page,payload);await expect(repeated).toBeOK();
      expect((await data<DocumentView>(await api(page,{action:'view',orderId:order.id}))).history).toHaveLength(1);
      expect((await api(worker,{id:entry.id,orderId:order.id},true)).status()).toBe(403);
      expect((await api(worker,payload)).status()).toBe(403);
      expect((await api(page,{id:entry.id,orderId:randomUUID()},true)).status()).toBe(409);
      await panel.screenshot({path:info.outputPath(choice+'.png'),animations:'disabled'});
      if(choice==='advance') {
        const final={...payload,version:1,amount:1698,choice:'paid',reference:'TEST-final'};
        expect((await api(page,{...final,commandId:randomUUID(),confirmed:false})).status()).toBe(400);
        expect((await api(page,{...final,commandId:randomUUID(),amount:1699})).status()).toBe(400);
        expect((await api(page,{...payload,amount:900})).status()).toBe(409);
        const collision=await Promise.all([api(page,{...final,commandId:randomUUID()}),api(page,{...final,commandId:randomUUID()})]);
        expect(collision.map(r=>r.status()).sort()).toEqual([200,409]);
        const closed=await data<DocumentView>(await api(page,{action:'view',orderId:order.id}));
        expect(closed.history.map(d=>[d.kind,d.paidCents,d.dueCents])).toEqual([['confirmation',2698,0],['invoice',1000,1698]]);
      }
      const reread=await api(page,{orderId:order.id,id:entry.id},true);
      await expect(reread).toBeOK();expect(hash(await reread.body())).toBe(hash(pdf));
      archived.push({orderId:order.id,id:entry.id,sha:hash(pdf)});
      evidence.push({choice,order:order.number,document:entry.number,locale:entry.locale,gross:2698,net:2267,vat:431,paid,due,pages:pages.length,sha256:hash(pdf)});
    }
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{
      const reader=await restored.page();await restored.login(reader,'reception');
      for(const {orderId,id,sha} of archived){
        const response=await api(reader,{orderId,id},true,restored.origin);await expect(response).toBeOK();
        expect(hash(await response.body())).toBe(sha);
      }
    }finally{await restored.close();}
    await writeFile(info.outputPath('results.json'),JSON.stringify({browser:info.project.name,cases:evidence,receiptReplay:true,restoredPdfs:3,concurrentPayments:[200,409],masterAccessDenied:true},null,2)+'\n');
  }finally{await worker.close();await manager.close();}
});
