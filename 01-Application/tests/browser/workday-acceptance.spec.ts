import {test,expect,type Locator,type Page} from '@playwright/test';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {writeFile,readFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {accessOrigin,signIn,sessionState,accessFixture} from '../support/access-browser';
import {data,post,service,tax,price,registered,agree} from '../support/pricing-browser';
import {act,readQueue} from '../support/pickup-browser';
import {clock} from '../support/shift-browser';
import {german as de} from '../../src/localization/dictionaries/german';
import {timesheetText} from '../../src/shifts/timesheet-text';
import {berlinInstant,dayRule,defaultWeekHours} from '../../src/shifts/work-calendar';
import {sheetDuration,type TimesheetView} from '../../src/shifts/timesheet-contract';
import type {ShiftView} from '../../src/shifts/shift-contract';
import type {CorrectionReceipt} from '../../src/shifts/corrections-contract';

test('two full shifts on 22 and 8 pairs reconcile after drying, cleaning, a break and an approved arrival correction',async({page,browser},info)=>{
  test.setTimeout(180000);
  const day=new Date(), minute=60000;
  // A future business date keeps user sessions valid in both real browser cookie jars.
  day.setUTCDate(1);day.setUTCMonth(day.getUTCMonth()+1);day.setUTCHours(8,0,0,0);
  // F74: a working Friday of the studio calendar; a holiday (01.01.2027) would run as a shift outside working hours.
  const workday=(d:Date)=>dayRule(d.toISOString().slice(0,10),{hours:defaultWeekHours,holidays:{off:[],confirmed:[]},closedDays:[]}).kind==='workday';
  while(day.getUTCDay()!==5||!workday(day))day.setUTCDate(day.getUTCDate()+1);
  // F74 closes a shift at the planned end (17:00): the day starts at the planned 08:00 Berlin, so 510 minutes stay inside the plan.
  const anchor=day.toISOString().slice(0,10),base=berlinInstant(anchor,8*60);
  const clockPath=path.join(process.env.RS_DATA_ROOT!,'workday-time');
  async function advance(minutes:number){
    await writeFile(clockPath+'.next',String(base+minutes*minute),{mode:0o600});
    await rename(clockPath+'.next',clockPath);
    for(const view of [page,a,b]) await view.clock.setFixedTime(base+minutes*minute);
  }
  async function open(p:Page,role:string,url:string){
    if(!(await sessionState(p.request)).session)await signIn(p,role,{navigate:false});
    await p.goto(url);
  }
  async function commit(p:Page,action:string,click:()=>Promise<void>){
    const response=p.waitForResponse(r=>r.request().method()==='POST' && r.url().includes('/api/') && r.request().postDataJSON()?.action===action);
    await click();
    const reply=await response;
    expect(reply.ok(),await reply.text()).toBe(true);
    expect((await reply.json()).ok).toBe(true);
  }
  const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin});
  const staff=[{p:a,role:'processing',order:450,clean:30,paid:485},{p:b,role:'processing2',order:460,clean:20,paid:480}];
  const button=(p:Page|Locator,name:string)=>p.getByRole('button',{name,exact:true});
  const journal=(p:Page)=>clock(p,{action:'view',date:anchor}).then(r=>data<ShiftView>(r));
  try{
    await advance(0);await open(page,'management','/processing');
    const svc=await service(page),rule=await tax(page),rate=await price(page,svc.receipt.entityId,rule.receipt.entityId,{kind:'B2B'});
    const {intake}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'TEST Schuhe'}]);await agree(page,intake,svc.receipt.entityId,rate.entityId);
    const number=intake.number!,root=(await readQueue(page,number)).lots[0]!;
    await data(await act(page,{action:'split',lotId:root.id,expectedVersion:0,first:22,second:8,commandId:randomUUID()}));
    await data(await act(page,{action:'dry-place-create',name:'TEST S04',capacity:22,commandId:randomUUID()}));
    const lots=(await readQueue(page,number)).lots;
    const large=lots.find(l=>l.quantity===22)!,small=lots.find(l=>l.quantity===8)!;
    for(const [i,{p,role}] of staff.entries()){
      await open(p,role,'/shifts');await commit(p,'start',()=>button(p.getByTestId('shift-clock'),de.shStart).click());
      await data(await act(p,{action:'claim',lotId:i===0?large.id:small.id,expectedVersion:0,commandId:randomUUID()}));
      await p.goto('/processing');await commit(p,'start',()=>button(p,de.workStart).click());
    }
    async function pauseAndClean(p:Page,role:string,withDrying:boolean) {
      await open(p,role,'/processing');await button(p,de.workPause).click();
      await p.getByLabel(de.workReason).fill(withDrying?'TEST Trocknung':'TEST Reinigung des Arbeitsplatzes');
      await commit(p,'pause',()=>button(p,de.qConfirm).click());
      if(withDrying){
        await p.locator('.dry-lot summary').click();
        await commit(p,'dry-start',()=>button(p,de.dryStart).click());
      }
      await p.goto('/shifts');await commit(p,'general',()=>button(p,de.gwCleaning).click());
    }
    await advance(180);await pauseAndClean(a,'processing',true);
    await advance(190);await pauseAndClean(b,'processing2',false);
    await advance(210);
    for(const {p,role} of staff){
      await open(p,role,'/shifts');await commit(p,'break',()=>button(p,de.shBreak).click());
      expect((await journal(p)).general.category).toBeNull();
    }
    expect((await readQueue(a,number)).dryingPlaces!.find(p=>p.name==='TEST S04')!.busy).toBe(true);
    await advance(240);
    for(const [i,{p,role}] of staff.entries()){
      await open(p,role,'/shifts');await commit(p,'resume',()=>button(p,de.shResume).click());
      await p.goto('/processing');
      if(i===0)await commit(p,'dry-end',()=>button(p,de.dryEnd).click());
      await commit(p,'resume',()=>button(p,de.workResume).click());
    }
    await advance(510);
    for(const {p,role} of staff){
      await open(p,role,'/processing');await button(p,de.workFinish).click();
      await commit(p,'finish',()=>button(p,de.qConfirm).click());
      await p.goto('/shifts');await button(p,de.shEnd).click();
      await commit(p,'end',()=>p.getByRole('dialog').getByRole('button',{name:de.shEnd,exact:true}).click());
      expect((await journal(p)).day.workMs).toBe(480*minute);
    }
    const dried=(await readQueue(a,number)).lots.find(l=>l.id===large.id)!.drying!;
    expect(dried.ended!-dried.started).toBe(60*minute);
    const shift=(await journal(a)).day.shifts[0]!;
    const correction=await data<CorrectionReceipt>(await post(a,'shifts','corrections',{action:'submit',
      target:{first:shift.first,last:shift.last,revision:shift.revision,date:anchor,edit:{kind:'arrival',at:base-5*minute}},
      reason:'TEST Früherer Arbeitsbeginn',commandId:randomUUID()}));
    expect((await journal(a)).day.workMs).toBe(480*minute);
    // Approval is allowed only after the last day of the respective period.
    const afterPeriod=new Date(base);afterPeriod.setUTCMonth(afterPeriod.getUTCMonth()+1,8);
    await advance((afterPeriod.getTime()-base)/minute);
    await open(page,'management','/shifts/timesheet');
    const words=timesheetText.de;
    await page.getByLabel(words.employee).selectOption(accessFixture('processing').id);
    await page.getByLabel(words.anchor).fill(anchor);
    await expect(button(page,words.approve)).toBeDisabled();
    await data(await post(page,'shifts','corrections',{action:'approve',id:correction.id,note:'',confirmSelf:false,commandId:randomUUID()}));
    const results=[];
    for(const {p,role,order,clean,paid} of staff){
      await open(p,role,'/shifts');await p.getByLabel(de.shDate).fill(anchor);
      const ledger=(await journal(p)).day;
      const totals=ledger.intervals.reduce((sum,i)=>({...sum,[i.state]:sum[i.state]+i.to-i.from}),{working:0,onBreak:0});
      expect(totals).toEqual({working:paid*minute,onBreak:30*minute});
      expect(ledger).toMatchObject({workMs:totals.working,breakMs:totals.onBreak,orderMs:order*minute,general:[{category:'cleaning',ms:clean*minute}]});
      await expect(p.locator('.shift-day-total')).toContainText(sheetDuration(ledger.workMs));
      await expect(p.getByTestId('shift-day-breakdown').locator('dd')).toHaveText([sheetDuration(order*minute),sheetDuration(clean*minute),sheetDuration((paid-order-clean)*minute)]);
      await page.goto('/shifts/timesheet');await page.getByLabel(words.employee).selectOption(accessFixture(role).id);
      await page.getByLabel(words.anchor).fill(anchor);
      for(const kind of ['week','month'] as const){
        await button(page,words[kind]).click();
        const view=await data<TimesheetView>(await post(p,'shifts','timesheets',{action:'view',kind,anchor}));
        expect(view.days.find(d=>d.date===anchor)?.intervals).toEqual(ledger.intervals);
        expect(view.workMs).toBe(ledger.workMs);expect(view.breakMs).toBe(ledger.breakMs);
        await expect(page.getByTestId('ts-work')).toHaveText(sheetDuration(ledger.workMs));
        await expect(page.getByTestId('ts-break')).toHaveText(sheetDuration(ledger.breakMs));
        await button(page,words.approve).click();await page.getByRole('dialog').getByRole('button',{name:words.confirm,exact:true}).click();
        const down=page.waitForEvent('download');await button(page,words.download).click();
        const file=info.outputPath(role+'-'+kind+'.pdf');const item=await down;
        expect(item.suggestedFilename()).toContain('v1');await item.saveAs(file);
        const pages=JSON.parse(execFileSync('/usr/bin/swift',['tests/support/read-timesheet-pdf.swift',file],{encoding:'utf8',timeout:45000})) as string[];
        const text=pages.join('\n');expect(text).toContain(words.approved);expect(text).toContain('TEST '+role);expect(text).toContain('TEST management');
        const row=text.split('\n').find(l=>l.includes(anchor.split('-').reverse().join('.'))&&l.trimEnd().endsWith(sheetDuration(ledger.workMs)+' '+sheetDuration(ledger.breakMs)));
        expect(row).toBeDefined();
        expect(pages[0]!.split('\n')).toContain(sheetDuration(ledger.workMs)+' '+sheetDuration(ledger.breakMs));
        const archive=await post(p,'shifts','timesheets/pdf',{action:'archive',kind,anchor,version:1,locale:'de'});
        expect(archive.status()).toBe(200);const bytes=await readFile(file);expect(await archive.body()).toEqual(bytes);
        results.push({employee:role,kind,date:anchor,orderMinutes:order,cleaningMinutes:clean,workMinutes:paid,breakMinutes:30,
          unclassifiedMinutes:paid-order-clean,pdfDay:row,sha256:createHash('sha256').update(bytes).digest('hex')});
      }
    }
    await writeFile(info.outputPath('full-shift.json'),JSON.stringify({engine:info.project.name,version:browser.version(),dryingMinutes:60,
      correctionMinutes:5,approvalBlockedWhilePending:true,results},null,2)+'\n');
  } finally {await a.close();await b.close();}
});
