import { execFileSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page, type Download } from '@playwright/test';
import { accessFixture, accessOrigin, signIn } from '../support/access-browser';
import { data, post } from '../support/pricing-browser';
import { clock, startTestShift } from '../support/shift-browser';
import { berlinDate } from '../../src/shifts/berlin-calendar';
import { openRestoredAtelier, takeAtelierBackup } from '../support/restored-atelier';
import type { ShiftView } from '../../src/shifts/shift-contract';
import type { CorrectionReceipt } from '../../src/shifts/corrections-contract';
import { sheetDuration, type TimesheetView } from '../../src/shifts/timesheet-contract';
import { timesheetText } from '../../src/shifts/timesheet-text';
import { PDFDocument } from 'pdf-lib';

const {de,ru}=timesheetText, where='/shifts/timesheet', anchor='2026-10-25', hour=3600000;
const sheet=(p:Page,body:Record<string,unknown>)=>post(p,'shifts','timesheets',body);
const print=(p:Page,body:Record<string,unknown>,origin=accessOrigin)=>post(p,'shifts','timesheets/pdf',body,origin);
async function download(download:Download,path:string) {
  await download.saveAs(path);
  const pages=JSON.parse(execFileSync('/usr/bin/swift',['tests/support/read-timesheet-pdf.swift',path],{encoding:'utf8',timeout:45000})) as string[];
  expect(pages.length).toBeGreaterThan(0);
  const bytes=await readFile(path);
  expect((await PDFDocument.load(bytes,{updateMetadata:false})).getAuthor()).toBe('ReSchuhe Studio');
  expect(bytes.toString('ascii',0,5)).toBe('%PDF-');
  return {pages,text:pages.join('\n'),sha256:createHash('sha256').update(bytes).digest('hex')};
}
test('reconciles every day of week and month with the employee journal and downloaded PDFs, then restores the issued editions',async({page,browser},info)=>{
  test.setTimeout(150000);
  const leader=await browser.newPage({baseURL:accessOrigin});
  try {
    const worker=(await signIn(page,'processing',{navigate:false})).employee;
    await page.goto('/shifts');
    await page.getByLabel('Arbeitstag · Berlin').fill('2026-10-19');
    await expect(page.locator('.shift-day-total')).toContainText('08:00:00');
    await expect(page.locator('.shift-day-total')).toContainText('00:30:00');
    await page.getByRole('link',{name:de.title}).click();
    await expect(page.getByRole('heading',{name:de.title})).toBeVisible();
    await page.getByLabel(de.anchor).fill(anchor);
    await expect(page.getByTestId('ts-work')).toHaveText('18:00:00');
    await expect(page.getByRole('button',{name:de.approve})).toHaveCount(0);
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await signIn(leader,'management',{navigate:false});await leader.goto(where);
    await leader.getByLabel(de.employee).selectOption(worker.id);
    await leader.getByLabel(de.anchor).fill(anchor);
    const results=[];
    for(const kind of ['week','month'] as const) {
      const words=kind==='week'?de:ru;
      if(kind==='month'){
        await leader.getByRole('button',{name:'Русский',exact:true}).click();
        await leader.getByRole('button',{name:ru.month,exact:true}).click();
        await page.getByRole('button',{name:de.month,exact:true}).click();
      }
      const w=kind==='week'?'18:00:00':'19:30:00';
      await expect(leader.getByTestId('ts-work')).toHaveText(w);await expect(page.getByTestId('ts-work')).toHaveText(w);
      await expect(leader.getByTestId('ts-break')).toHaveText('00:45:00');
      const view=await data<TimesheetView>(await sheet(page,{action:'view',kind,anchor}));
      const matchingDays=[];
      for(const day of view.days) {
        const j=(await data<ShiftView>(await clock(page,{action:'view',date:day.date}))).day;
        const cells=leader.locator('tr[data-date="'+day.date+'"] td');
        await expect(cells).toHaveText([sheetDuration(j.workMs),sheetDuration(j.breakMs)]);
        expect(day.intervals).toEqual(j.intervals);
        matchingDays.push({date:day.date,workMs:j.workMs,breakMs:j.breakMs});
      }
      expect(sheetDuration(matchingDays.reduce((sum,d)=>sum+d.workMs,0))).toBe(w);
      expect(matchingDays.reduce((sum,d)=>sum+d.breakMs,0)).toBe(.75*hour);
      await leader.locator('tr[data-date="2026-10-25"] summary').click();
      await expect(leader.locator('tr[data-date="2026-10-25"] details')).toContainText(/GMT\+2|UTC\+2/);
      await expect(leader.locator('tr[data-date="2026-10-25"] details')).toContainText(/GMT\+1|UTC\+1/);
      await leader.getByRole('button',{name:words.approve,exact:true}).click();
      await leader.getByRole('dialog').getByRole('button',{name:words.confirm,exact:true}).click();
      const button=leader.getByRole('button',{name:words.download,exact:true});
      await expect(button).toBeVisible();
      const downloading=leader.waitForEvent('download');await button.click();
      const downloaded=await downloading;expect(downloaded.suggestedFilename()).toContain('v1');
      const file=await download(downloaded,info.outputPath(kind+'-approved.pdf'));
      expect(file.text).toContain(words.title);expect(file.text).toContain('TEST processing');expect(file.text).toContain('TEST management');
      expect(file.text).toContain(words.approved);expect(file.text).toContain(w);expect(file.text).toContain('00:45:00');
      for(const d of matchingDays){
        const date=d.date.split('-').reverse().join('.');
        const row=file.text.split('\n').find(line=>line.includes(date) && line.trimEnd().endsWith(sheetDuration(d.workMs)+' '+sheetDuration(d.breakMs)));
        expect(row, 'PDF day '+date).toBeDefined();
      }
      await leader.locator('.ts-summary').screenshot({path:info.outputPath(kind+'-summary.png'),animations:'disabled'});
      results.push({kind,employee:'TEST processing',working:w,breaks:'00:45:00',days:matchingDays,pages:file.pages.length,sha256:file.sha256});
    }
    await leader.evaluate(()=>window.scrollTo(0,0));
    await leader.screenshot({path:info.outputPath('month-desktop.png'),animations:'disabled'});
    await leader.emulateMedia({reducedMotion:'reduce'});await leader.setViewportSize({width:390,height:844});
    await expect(leader.getByRole('button',{name:ru.download,exact:true})).toBeVisible();
    expect(await leader.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
    await leader.screenshot({path:info.outputPath('month-narrow.png'),animations:'disabled'});
    const backup=takeAtelierBackup(),restored=await openRestoredAtelier(browser,backup);
    try{
      const viewer=await restored.page();await restored.login(viewer,'processing');
      for(const entry of results){
        const res=await print(viewer,{action:'archive',kind:entry.kind,anchor,version:1,locale:entry.kind==='week'?'de':'ru'},restored.origin);
        expect(res.status()).toBe(200);expect(res.headers()['cache-control']).toContain('no-store');
        expect(createHash('sha256').update(await res.body()).digest('hex')).toBe(entry.sha256);
      }
    } finally{await restored.close();}
    await writeFile(info.outputPath('reconciliation.json'),JSON.stringify({engine:info.project.name,version:browser.version(),restoredByteForByte:true,results},null,2));
  } finally{await leader.close();}
});
test('shows an open shift and a proposed break, blocks approval, allows a clearly marked draft, and protects the archive',async({page,browser},info)=>{
  test.setTimeout(95000);
  const worker=await browser.newPage({baseURL:accessOrigin}), admin=await browser.newPage({baseURL:accessOrigin});
  try {
    const target=(await signIn(worker,'processing',{navigate:false})).employee;
    // F74 (owner decision 11.12.2026) closes the seeded October shift by its safety limit; an open shift is one started today.
    await signIn(admin,'reception',{navigate:false});await startTestShift(admin);
    const current=berlinDate(Date.now());
    await signIn(page,'management',{navigate:false});await page.goto(where);
    await page.getByLabel(de.employee).selectOption(accessFixture('reception').id);await page.getByLabel(de.anchor).fill(current);
    await expect(page.getByText(new RegExp(de.openFrom))).toBeVisible();
    await expect(page.getByRole('button',{name:de.approve,exact:true})).toBeDisabled();
    const downloading=page.waitForEvent('download');await page.getByRole('button',{name:de.draftPdf}).click();
    const draft=await download(await downloading,info.outputPath('open-draft.pdf'));
    expect(draft.text).toContain(de.draft);expect(draft.text).toContain(de.openFrom);
    await page.getByLabel(de.anchor).fill(anchor);
    const request=await data<CorrectionReceipt>(await post(worker,'shifts','corrections',{action:'submit',reason:'TEST missing break',
      target:{first:3,last:6,revision:0,date:'2026-10-19',edit:{kind:'break',index:null,from:Date.parse('2026-10-19T12:00Z'),to:Date.parse('2026-10-19T12:10Z')}},commandId:randomUUID()}));
    await page.getByLabel(de.employee).selectOption(target.id);
    await expect(page.locator('.ts-blocker').filter({hasText:de.pending})).toContainText('#'+request.id);
    await expect(page.getByRole('button',{name:de.approve,exact:true})).toBeDisabled();
    await page.locator('.ts-summary').screenshot({path:info.outputPath('pending-summary.png'),animations:'disabled'});
    const v=await data<TimesheetView>(await sheet(worker,{action:'view',kind:'week',anchor}));
    const approve={action:'approve',kind:'week',anchor,employee:target.id,version:v.history[0]?.version??0,digest:v.digest};
    expect((await sheet(page,approve)).status()).toBe(409);
    expect((await sheet(worker,approve)).status()).toBe(403);
    await signIn(admin,'admin',{navigate:false});
    expect((await sheet(admin,{action:'members'})).status()).toBe(403);
    expect((await print(admin,{action:'archive',kind:'week',anchor,employee:target.id,version:1,locale:'de'})).status()).toBe(403);
    const response=await page.request.post(accessOrigin+'/api/shifts/timesheets/pdf',{headers:{Origin:accessOrigin},data:{action:'draft'}});
    expect(response.status()).toBe(403);
    await data(await post(page,'shifts','corrections',{action:'reject',id:request.id,note:'TEST verified journal',confirmSelf:false,commandId:randomUUID()}));
    await page.getByRole('button',{name:de.refresh,exact:true}).click();
    await expect(page.locator('.ts-blocker')).toHaveCount(0);
    // Exercise revision and archival even when this scenario runs by itself.
    if (!v.history.length) {
      const clean=await data<TimesheetView>(await sheet(worker,{action:'view',kind:'week',anchor}));
      await data(await sheet(page,{...approve,version:0,digest:clean.digest}));
    }
    const archived={action:'archive',kind:'week',anchor,version:1,locale:'de'};
    const old=await (await print(worker,archived)).body();
    const accepted=await data<CorrectionReceipt>(await post(worker,'shifts','corrections',{action:'submit',reason:'TEST actual departure',
      target:{first:3,last:6,revision:0,date:'2026-10-19',at:Date.parse('2026-10-19T15:45Z')},commandId:randomUUID()}));
    await data(await post(page,'shifts','corrections',{action:'approve',id:accepted.id,note:'',confirmSelf:false,commandId:randomUUID()}));
    await page.getByRole('button',{name:de.refresh,exact:true}).click();
    await expect(page.locator('.ts-summary')).toContainText(de.changed);
    await expect(page.getByTestId('ts-work')).toHaveText('18:15:00');
    await page.getByRole('button',{name:de.approve,exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:de.confirm,exact:true}).click();
    await expect(page.locator('.ts-history li')).toHaveCount(2);
    expect((await (await print(worker,archived)).body()).equals(old)).toBe(true);
    const revised=page.waitForEvent('download');await page.getByRole('button',{name:de.download,exact:true}).click();
    const newFile=await download(await revised,info.outputPath('revised-v2.pdf'));
    expect(newFile.text).toContain('18:15:00');expect(newFile.text).toContain('Version 2');expect(newFile.text).toContain('TEST management');
    await writeFile(info.outputPath('blockers.json'),JSON.stringify({engine:info.project.name,revisedWork:'18:15:00',originalPreserved:true,openBlocked:true,pendingBlocked:true,openWork:'00:30:00',draftRead:true,approvalHTTP:409,employeeReviewHTTP:403,adminTeamHTTP:403,adminDocumentHTTP:403,missingCsrfHTTP:403},null,2));
  } finally{await worker.close();await admin.close();}
});
