import { test, expect, type Page, type Locator } from '@playwright/test';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { registerText } from '../../src/accounting-register/text';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import type { AccountingRegister } from '../../src/accounting-register/contract';
import { archiveText } from '../../src/invoice-archive/text';
import { documentText } from '../../src/reception-documents/text';
import { documentMoney, type DocumentView } from '../../src/reception-documents/contract';
import { berlinDayBounds, berlinDate } from '../../src/shifts/berlin-calendar';
import { accessOrigin, signIn, sessionState } from '../support/access-browser';
import { acceptedDocumentOrder, documentApi } from '../support/document-browser';
import { command, data } from '../support/pricing-browser';
import { takeAtelierBackup, openRestoredAtelier } from '../support/restored-atelier';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const plain = (text: string) => text.replace(/\s+/gu,' ').trim();
async function registerApi(page: Page, body: object, origin = accessOrigin) {
  const { session } = await sessionState(page.request, origin);
  return page.request.post(origin+'/api/accounting-register', {headers:{Origin:origin,'X-CSRF-Token':session!.csrfToken},data:body});
}
async function download(page: Page, button: Locator, file: string) {
  const waiting = page.waitForEvent('download');
  await button.click();
  await (await waiting).saveAs(file);
}
function csvRows(file: string): string[][] {
  return JSON.parse(execFileSync('/usr/bin/python3',['-c',
    'import sys,csv,json; print(json.dumps(list(csv.reader(open(sys.argv[1],encoding="utf-8-sig",newline=""),delimiter=";"))))',file],{encoding:'utf8'}));
}

test('The accounting register reconciles the issued PDFs across a Berlin month boundary',async({page,browser},info)=>{
  test.setTimeout(180000);
  const management=await browser.newContext({baseURL:accessOrigin});
  const manager=await management.newPage(), editor=await management.newPage();
  const worker=await browser.newPage({baseURL:accessOrigin});
  const locale=info.project.name==='chromium'?'de':'ru', m=registerText[locale], desk=documentText.ru;
  const money=(n:number)=>documentMoney(n,locale);
  const end=new Date(berlinDate(Date.now()).slice(0,7)+'-01T12:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1);
  const second=end.toISOString().slice(0,10), midnight=berlinDayBounds(second)[0], first=berlinDate(midnight-1);
  const period={from:first,until:second}, clockFile=path.join(process.env.RS_DATA_ROOT!,'workday-time');
  async function moveClock(at:number) {
    await writeFile(clockFile+'.next',String(at),{mode:0o600}); await rename(clockFile+'.next',clockFile);
    for(const tab of [page,manager,editor,worker])await tab.clock.setFixedTime(at);
  }
  async function selectPeriod(from:string,until:string) {
    const form=manager.getByRole('form',{name:m.period});
    await form.getByLabel(m.from,{exact:true}).fill(from); await form.getByLabel(m.until,{exact:true}).fill(until);
    await form.getByRole('button',{name:m.apply}).click();
  }
  const summary=manager.getByRole('region',{name:m.summary});
  async function amounts(net:number,vat:number,gross:number,received:number) {
    await expect(summary.locator('.register-totals dd')).toHaveText([gross,net,vat,received].map(money));
  }
  try {
    await moveClock(midnight-120000);
    await signIn(manager,'management'); await signIn(worker,'processing',{navigate:false});
    await data(await documentApi(manager,{action:'save-issuer',version:0,name:'TEST ReSchuhe Studio',address:'Studioweg 8, Rosenheim',iban:'',taxId:''}));
    await expect(await command(manager,'install-studio-list',{commandId:randomUUID(),taxConfigurationId:null})).toBeOK();
    await signIn(page,'reception'); await page.getByRole('button',{name:'Русский',exact:true}).click();
    const order=await acceptedDocumentOrder(page,true), panel=page.getByTestId('order-documents');
    await panel.getByRole('radio',{name:desk.unpaid}).check();
    await panel.getByLabel(desk.language).selectOption('de');
    await panel.getByRole('button',{name:desk.issue}).click(); await expect(panel.getByRole('status')).toHaveText(desk.created);
    const invoice=(await data<DocumentView>(await documentApi(page,{action:'view',orderId:order.id}))).history[0]!;
    await download(page,panel.getByRole('button',{name:desk.download}),info.outputPath('issued.pdf'));

    await editor.goto('/invoices/'+invoice.id);
    const detail=editor.getByTestId('invoice-detail');
    async function correction(price:boolean) {
      const ui=price?locale:'de', a=archiveText[ui];
      await editor.getByRole('banner').getByRole('button',{name:ui==='de'?'Deutsch':'Русский',exact:true}).click();
      await detail.getByRole('button',{name:a.add}).click();
      const form=detail.getByRole('form',{name:a.add});
      if(price){
        const service=form.getByLabel(a.service,{exact:true});
        await service.selectOption(await service.locator('option').filter({hasText:ui==='de'?'Imprägnierung':'Защитная пропитка'}).getAttribute('value'));
        await form.getByLabel(a.price+' (€)').fill('4,99');
      }else await form.getByLabel(a.address).fill('Musterweg 12\n83022 Rosenheim\nDE');
      await form.getByLabel(a.reason).fill(price?'Schutzpreis vereinbart':'Hausnummer berichtigt');
      await form.getByLabel(a.lang).selectOption(price?'ru':'de');
      await form.getByRole('button',{name:a.save}).click();
      await expect(detail.getByRole('status')).toHaveText(a.saved);
      await expect(detail.getByRole('article')).toHaveCount(price?2:1);
    }
    await correction(false);
    await manager.goto('/invoices');
    if(locale==='ru')await manager.getByRole('banner').getByRole('button',{name:'Русский',exact:true}).click();
    await manager.getByRole('link',{name:m.title}).click(); await expect(manager).toHaveURL(/\/invoices\/register$/);
    await selectPeriod(first,second); await amounts(2267,431,2698,0);
    await moveClock(midnight+60000); await correction(true);
    await manager.getByRole('button',{name:m.zip}).click();
    const conflict=summary.getByTestId('conflict-state'); await expect(conflict).toHaveAttribute('role','alert'); await expect(conflict).toContainText(m.conflict);
    await conflict.getByRole('button',{name:(locale==='de'?german:russian).stateRefresh,exact:true}).click(); await amounts(2099,399,2498,0);
    await page.reload(); await panel.getByRole('button',{name:desk.next}).click();
    await panel.getByRole('radio',{name:desk.paid,exact:true}).check(); await panel.getByLabel(desk.language).selectOption('ru');
    await panel.getByLabel(desk.source).selectOption('till'); await panel.getByLabel(desk.verify).check();
    await panel.getByRole('button',{name:desk.issue}).click(); await expect(panel.getByRole('status')).toHaveText(desk.created);
    await selectPeriod(first,first); await amounts(2267,431,2698,0);
    await expect(summary.locator('tbody tr')).toHaveCount(2);
    await selectPeriod(second,second); await amounts(-168,-32,-200,2498);
    await expect(summary.locator('tbody tr')).toHaveCount(2);
    await selectPeriod(second,first); await expect(manager.getByRole('form',{name:m.period}).getByRole('alert')).toHaveText(m.invalid);
    const empty=berlinDate(midnight-3*86400000);
    await selectPeriod(empty,empty); await amounts(0,0,0,0); await expect(summary).toContainText(m.empty);
    await selectPeriod(first,second); await amounts(2099,399,2498,2498);
    const register=await data<AccountingRegister>(await registerApi(manager,{action:'view',...period}));
    expect(register.rows.map(row=>[row.kind,row.printed.gross,row.effect.gross,row.received])).toEqual([
      ['invoice',2698,2698,0],['correction',2698,0,0],['correction',2498,-200,0],['confirmation',2498,0,2498]]);
    const zip=info.outputPath('example.zip'),csv=info.outputPath('register.csv');
    await download(manager,summary.getByRole('button',{name:m.csv}),csv);
    await download(manager,summary.getByRole('button',{name:m.zip}),zip);
    const members=execFileSync('/usr/bin/unzip',['-Z1',zip],{encoding:'utf8'}).trim().split('\n').sort();
    expect(members).toEqual(['Register.csv','Summen.csv',...register.rows.map(row=>'PDF/'+row.number+'.pdf')].sort());
    const extract=(file:string)=>execFileSync('/usr/bin/unzip',['-p',zip,file]);
    expect(extract('Register.csv')).toEqual(await readFile(csv));
    const sumFile=info.outputPath('totals.csv'); await writeFile(sumFile,extract('Summen.csv'));
    expect(csvRows(sumFile)[1]).toEqual([first,second,'4','20,99','3,99','24,98','24,98',m.scopeB2C]);
    const lines=csvRows(csv); expect(lines.length).toBe(5);
    // F62: studio-only register, marked on screen, in each CSV row and in the totals file.
    expect(register.channels).toEqual(['B2C']);
    await expect(summary.getByTestId('register-scope')).toHaveText(m.scope+': '+m.scopeB2C);
    expect(lines[0]!.at(-1)).toBe(m.customerKind); expect(lines.slice(1).every(line=>line.at(-1)===m.B2C)).toBe(true);
    const sourceHashes:Record<string,string>={};
    for(const row of register.rows) {
      const tableRow=summary.getByRole('row').filter({has:manager.getByRole('button',{name:row.number,exact:true})});
      await expect(tableRow.locator('td').nth(2)).toContainText(money(row.printed.gross));
      await expect(tableRow.locator('td').nth(3)).toHaveText(money(row.effect.gross));
      await tableRow.getByRole('button',{name:row.number,exact:true}).click();
      const viewer=manager.getByTestId('register-pdf'); await expect(viewer.locator('canvas')).toBeVisible();
      const file=info.outputPath(row.number+'.pdf'); await download(manager,viewer.getByRole('link',{name:archiveText[locale].download}),file);
      const original=await readFile(file); expect(extract('PDF/'+row.number+'.pdf')).toEqual(original);
      if(row.kind==='invoice')expect(original).toEqual(await readFile(info.outputPath('issued.pdf')));
      sourceHashes[row.number]=hash(original);
      const printed=plain(JSON.parse(execFileSync('/usr/bin/swift',['tests/support/read-timesheet-pdf.swift',file],{encoding:'utf8'})).join(' '));
      const copy=documentText[row.locale], csvLine=lines.find(line=>line[1]===row.number)!;
      const pdfMoney=(cents:number)=>plain(documentMoney(cents,row.locale));
      expect(printed).toContain(plain(copy.net+' '+pdfMoney(row.printed.net)));
      expect(printed).toContain(plain(copy.vat+' 19 % '+pdfMoney(row.printed.vat)));
      expect(printed).toContain(plain(copy.gross+' '+pdfMoney(row.printed.gross)));
      expect(csvLine.slice(8,15).map(value=>Math.round(Number(value.replace(',','.'))*100))).toEqual(
        [row.printed.net,row.printed.vat,row.printed.gross,row.effect.net,row.effect.vat,row.effect.gross,row.received]);
      await viewer.getByRole('button',{name:archiveText[locale].close}).click();
    }
    await summary.screenshot({path:info.outputPath('register.png'),animations:'disabled'});
    for(const employee of [page,worker]){
      for(const action of ['view','csv','zip']){
        const extra=action==='view'?{}:{locale,version:register.version};
        expect((await registerApi(employee,{action,...period,...extra})).status()).toBe(403);
      }
    }
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try {
      const reader=await restored.page(); await restored.login(reader,'management');
      const copy=await data<AccountingRegister>(await registerApi(reader,{action:'view',...period},restored.origin));
      expect(copy).toEqual(register);
      const archive=await registerApi(reader,{action:'zip',...period,version:copy.version,locale},restored.origin);
      await expect(archive).toBeOK(); expect(hash(await archive.body())).toBe(hash(await readFile(zip)));
    } finally { await restored.close(); }
    await writeFile(info.outputPath('results.json'),JSON.stringify({browser:info.project.name,version:browser.version(),period,locale,
      totals:register.totals,rows:register.rows.map(({number,kind,printed,effect,received})=>({number,kind,printed,effect,received})),pdfHashes:sourceHashes,
      zipSha256:hash(await readFile(zip)),restoredZipIdentical:true,accessDenied:['Reception','ProcessingEmployee']},null,2));
  } finally { await management.close(); await worker.close(); }
});
