import {test,expect,type Page} from '@playwright/test';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile} from 'node:fs/promises';
import {PDFArray,PDFDict,PDFDocument,PDFName,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import type {InvoiceArchiveDetail} from '../../src/invoice-archive/contract';
import {archiveText} from '../../src/invoice-archive/text';
import {documentMoney,type DocumentView} from '../../src/reception-documents/contract';
import {acceptedDocumentOrder,documentApi} from '../support/document-browser';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
import {command,data} from '../support/pricing-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';

const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const money=(value:number,locale:'de'|'ru')=>documentMoney(value,locale);
const compact=(text:string)=>text.replace(/\s+/gu,' ').trim();
const printed=(file:string)=>compact((JSON.parse(execFileSync('/usr/bin/swift',['tests/support/read-timesheet-pdf.swift',file],{encoding:'utf8'})) as string[]).join(' '));
async function archive(page:Page,body:object,pdf=false,origin=accessOrigin){
  const session=(await sessionState(page.request,origin)).session!;
  return page.request.post(origin+'/api/invoice-archive'+(pdf?'/pdf':''),{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:body});
}
async function attachment(bytes:Uint8Array){
  const doc=await PDFDocument.load(bytes);
  const names=doc.catalog.lookup(PDFName.of('Names'),PDFDict).lookup(PDFName.of('EmbeddedFiles'),PDFDict).lookup(PDFName.of('Names'),PDFArray);
  expect(names.size()).toBe(2);
  const embedded=names.lookup(1,PDFDict).lookup(PDFName.of('EF'),PDFDict).lookup(PDFName.of('F'));
  if(!(embedded instanceof PDFRawStream))throw Error('Embedded original PDF is missing');
  return hash(decodePDFRawStream(embedded).decode());
}
test('Archive preserves the issued original across bilingual address and service-price corrections',async({page,browser},info)=>{
  test.setTimeout(180000);
  const manager=await browser.newPage({baseURL:accessOrigin}),master=await browser.newPage({baseURL:accessOrigin});
  manager.setDefaultTimeout(15000);page.setDefaultTimeout(15000);
  try{
    await signIn(manager,'management');await signIn(master,'processing',{navigate:false});
    await data(await documentApi(manager,{action:'save-issuer',version:0,name:'TEST Musterstudio',address:'Studioweg 8, 83022 Rosenheim',taxId:'',iban:''}));
    await expect(await command(manager,'install-studio-list',{commandId:randomUUID(),taxConfigurationId:null})).toBeOK();
    await signIn(page,'reception');await page.getByRole('button',{name:'Русский',exact:true}).click();
    const order=await acceptedDocumentOrder(page,true),orderId=order.id;
    const originalLanguage=info.project.name==='chromium'?'de':'ru';
    const panel=page.getByTestId('order-documents');
    await panel.getByRole('radio',{name:'Выставить счёт',exact:true}).check();
    await panel.getByLabel('Язык документа').selectOption(originalLanguage);
    await panel.getByRole('button',{name:'Сохранить документ'}).click();
    await expect(panel.getByRole('status')).toHaveText('Документ сохранён');
    const invoice=(await data<DocumentView>(await documentApi(page,{action:'view',orderId}))).history[0]!,invoiceId=invoice.id;
    const initial=page.waitForEvent('download');await panel.getByRole('button',{name:'Скачать PDF'}).click();
    const originalPath=info.outputPath('original.pdf');await (await initial).saveAs(originalPath);
    const originalHash=hash(await readFile(originalPath)),initialText=printed(originalPath);
    expect(initialText).toContain('Musterweg 2');expect(initialText).toContain(compact(money(2698,originalLanguage)));
    await manager.goto('/invoices');
    await manager.getByLabel(archiveText.de.find).fill(order.number!);
    await manager.getByRole('button',{name:archiveText.de.filter,exact:true}).click();
    await manager.getByRole('link',{name:invoice.number,exact:true}).click();
    const detail=manager.getByTestId('invoice-detail');
    const checks=[];
    for(const [index,lang] of (['de','ru'] as const).entries()){
      const m=archiveText[lang],isPrice=index===1,expected=isPrice?2498:2698;
      if(isPrice)await manager.getByRole('banner').getByRole('button',{name:'Русский',exact:true}).click();
      await detail.getByRole('button',{name:m.add}).click();
      const form=detail.getByRole('form',{name:m.add});
      if(isPrice){
        const select=form.getByLabel(m.service,{exact:true});
        const id=await select.locator('option').filter({hasText:'Защитная пропитка'}).getAttribute('value');
        await select.selectOption(id!);await form.getByLabel(m.price+' (€)').fill('4,99');
      }else{await form.getByLabel(m.address).fill('Musterweg 12\n83022 Rosenheim\nDE');}
      await form.getByLabel(m.reason).fill(isPrice?'Согласована новая цена защиты':'Hausnummer berichtigt');
      await form.getByLabel(m.lang).selectOption(lang);
      const submission=manager.waitForRequest(r=>r.url().endsWith('/api/invoice-archive')&&r.postDataJSON()?.action==='correct');
      await form.getByRole('button',{name:m.save}).click();
      const payload=(await submission).postDataJSON();
      await expect(detail.getByRole('status')).toHaveText(m.saved);
      const state=await data<InvoiceArchiveDetail>(await archive(manager,{action:'detail',invoiceId})),last=state.corrections[0]!;
      expect(state.corrections).toHaveLength(index+1);
      expect(state.billing.address[0]).toBe('Musterweg 12');
      expect([state.billing.grossCents,state.billing.netCents,state.billing.taxes[0]!.taxCents]).toEqual([expected,isPrice?2099:2267,isPrice?399:431]);
      expect(state.original.grossCents).toBe(2698);
      await expect(await archive(manager,payload)).toBeOK();
      expect((await archive(manager,{...payload,commandId:randomUUID()})).status()).toBe(409);
      expect((await archive(page,payload)).status()).toBe(403);
      const row=detail.getByRole('article',{name:last.number});
      await row.getByRole('button',{name:m.correctionPdf}).click();
      const viewer=manager.getByTestId('invoice-preview');
      const canvas=viewer.locator('canvas');
      await expect(canvas).toBeVisible();
      expect(await canvas.evaluate(c=>{const el=c as HTMLCanvasElement;const pixels=el.getContext('2d')!.getImageData(0,0,el.width,el.height).data;let dark=0;for(let i=0;i<pixels.length;i+=16)if(pixels[i]!<120&&pixels[i+3]!>240)dark++;return dark;})).toBeGreaterThan(200);
      if(isPrice)await viewer.screenshot({path:info.outputPath('correction-preview.png'),animations:'disabled'});
      const saved=manager.waitForEvent('download');await viewer.getByRole('link',{name:m.download}).click();
      const filename=isPrice?'price.pdf':'address.pdf',correctionPath=info.outputPath(filename);
      await(await saved).saveAs(correctionPath);const bytes=await readFile(correctionPath),body=printed(correctionPath);
      for(const value of [last.number,invoice.number,m.correction,'Musterweg 12',m.reason,money(expected,lang),money(isPrice?399:431,lang)])expect(body).toContain(compact(value));
      if(isPrice)for(const value of [money(699,lang),money(499,lang),state.corrections[1]!.number])expect(body).toContain(compact(value));
      else expect(body).toContain('Musterweg 2');
      expect(await attachment(bytes)).toBe(originalHash);
      const reopened=manager.waitForResponse(r=>r.url().endsWith('/api/invoice-archive/pdf')&&!r.request().postDataJSON().correctionId);
      await viewer.getByRole('button',{name:m.sourcePdf}).click();
      expect(hash(await(await reopened).body())).toBe(originalHash);
      await expect(canvas).toBeVisible();await expect(viewer.getByRole('heading')).toContainText(invoice.number);
      const downloaded=manager.waitForEvent('download');await viewer.getByRole('link',{name:m.download}).click();
      const after=info.outputPath('original-after-'+index+'.pdf');await(await downloaded).saveAs(after);expect(hash(await readFile(after))).toBe(originalHash);
      await viewer.getByRole('button',{name:m.close}).click();
      checks.push({id:last.id,number:last.number,revision:last.revision,locale:lang,net:state.billing.netCents,vat:state.billing.taxes[0]!.taxCents,gross:expected,sha256:hash(bytes),embeddedOriginal:originalHash,openedOriginal:originalHash});
    }
    await manager.reload();await expect(detail.getByRole('article')).toHaveCount(2);
    await detail.screenshot({path:info.outputPath('history.png'),animations:'disabled'});
    await manager.getByRole('link',{name:archiveText.ru.back}).click();
    await manager.getByLabel(archiveText.ru.find).fill(checks[1]!.number.toLowerCase());await manager.getByLabel(archiveText.ru.correctedOnly).check();
    await manager.getByRole('button',{name:archiveText.ru.filter,exact:true}).click();
    await expect(manager.getByRole('link',{name:invoice.number})).toBeVisible();
    await page.reload();await expect(panel.locator('.doc-amounts dd')).toHaveText([2498,0,2498].map(n=>money(n,'ru')));
    await panel.getByRole('button',{name:archiveText.ru.history}).click();
    await expect(page.getByTestId('invoice-detail').getByRole('article')).toHaveCount(2);
    await expect(page.getByRole('button',{name:archiveText.ru.add})).toHaveCount(0);
    const filter={action:'list',query:'',from:'',until:'',beforeTime:null,beforeId:null,correctedOnly:false};
    expect((await archive(page,filter)).status()).toBe(403);
    expect((await archive(master,{action:'detail',invoiceId,orderId})).status()).toBe(403);
    expect((await archive(page,{invoiceId,orderId:randomUUID(),correctionId:checks[0]!.id},true)).status()).toBe(409);
    const pay={action:'issue',orderId,commandId:randomUUID(),choice:'paid',version:1,locale:'ru',source:'bank',amount:2498,confirmed:true,reference:'TEST-archive'};
    expect((await documentApi(page,pay)).status()).toBe(409);
    await expect(await documentApi(page,{...pay,billingRevision:2})).toBeOK();
    const receipt=(await data<DocumentView>(await documentApi(page,{action:'view',orderId}))).history[0]!;
    expect(receipt.paidCents).toBe(2498);expect(receipt.dueCents).toBe(0);expect(receipt.address[0]).toBe('Musterweg 12');
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try{const reader=await restored.page();await restored.login(reader,'reception');
      for(const f of [{id:undefined,sha256:originalHash},...checks]){
        const resp=await archive(reader,{invoiceId,orderId,correctionId:f.id},true,restored.origin);await expect(resp).toBeOK();expect(hash(await resp.body())).toBe(f.sha256);
      }
      const reviewer=await restored.page();await restored.login(reviewer,'management');
      const copy=await data<InvoiceArchiveDetail>(await archive(reviewer,{action:'detail',invoiceId},false,restored.origin));
      const protection=copy.billing.lines.find(l=>l.nameRu==='Защитная пропитка'||l.nameRu.includes('Защитная пропитка'))!;
      const priceChange={action:'correct',invoiceId,revision:2,paymentVersion:2,locale:'ru',payer:copy.billing.payer,address:copy.billing.address.join('\n'),
        reason:'TEST цена после оплаты',lineId:protection.id,lineCents:399};
      const racing=await Promise.all([1,2].map(()=>archive(reviewer,{...priceChange,commandId:randomUUID()},false,restored.origin)));
      expect(racing.map(r=>r.status()).sort()).toEqual([200,409]);
      const changed=await data<InvoiceArchiveDetail>(await archive(reader,{action:'detail',invoiceId,orderId},false,restored.origin));
      expect(changed.corrections).toHaveLength(3);expect(changed.paidCents-changed.billing.grossCents).toBe(100);
      const overpaid=await archive(reader,{invoiceId,orderId,correctionId:changed.corrections[0]!.id},true,restored.origin);
      await expect(overpaid).toBeOK();const creditPath=info.outputPath('after-payment.pdf');await writeFile(creditPath,await overpaid.body());
      expect(printed(creditPath)).toContain(compact(archiveText.ru.credit+' '+money(100,'ru')));
    }finally{await restored.close();}
    await writeFile(info.outputPath('results.json'),JSON.stringify({browser:info.project.name,version:browser.version(),invoice:invoice.number,order:order.number,originalLanguage,originalGross:2698,originalHash,checks,restored:3,paidAfterCorrection:2498,stalePaymentRejected:true,concurrentCorrections:[200,409],overpaymentOnRestoredCopy:100},null,2));
  }catch(error){await info.attach('archive-screen',{body:await manager.locator('body').ariaSnapshot(),contentType:'text/plain'});throw error;}
  finally{await manager.close();await master.close();}
});
