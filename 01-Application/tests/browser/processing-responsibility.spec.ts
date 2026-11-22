import {test,expect,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {accessOrigin,loginAfterLogout,signIn,accessFixture,accessCommand} from '../support/access-browser';
import {post,data,registered,agree,service,tax,price} from '../support/pricing-browser';
import type {AccessEmployee} from '../../src/staff-access/access-contract';
import type {QueuePage,LotCommand} from '../../src/processing/queue-contract';
import {german as de} from '../../src/localization/dictionaries/german';
import {russian as ru} from '../../src/localization/dictionaries/russian';

const action=(p:Page,body:object)=>post(p,'processing','actions',body as Record<string,unknown>);
const read=(p:Page,query:string)=>post(p,'processing','queue',{query}).then(r=>data<QueuePage>(r));
const card=(p:Page,id:string)=>p.locator('[data-lot-id="'+id+'"]');
async function setup(p:Page,kind:'B2C'|'B2B',items:Record<string,unknown>[]){
 const s=await service(p),t=await tax(p),v=await price(p,s.receipt.entityId,t.receipt.entityId,{kind});
 const batch=await registered(p,kind,items);await agree(p,batch.intake,s.receipt.entityId,v.entityId);return batch.intake;
}
async function openQueue(p:Page,query:string){
 await p.goto('/processing');await p.getByLabel(de.queueSearch).fill(query);await p.getByLabel(de.queueSearch).press('Enter');
}

test('07.2 split, parallel assignments, reasoned transfer and receipt recovery across navigation',async({page,browser},info)=>{
 test.setTimeout(60000);
 await signIn(page,'management',{navigate:false});
 const order=await setup(page,'B2B',[{mode:'group',quantity:30,category:'Arbeitsschuhe'}]);
 const rs=order.number!,root=(await read(page,rs)).lots[0]!;
 const desk=await browser.newPage({baseURL:accessOrigin});await signIn(desk,'reception',{navigate:false});await desk.goto('/orders/'+order.id);
 await expect(desk.getByTestId('order-processing-summary')).toContainText(de.queueLots+': 1');
 await openQueue(page,rs);
 const sent:LotCommand[]=[];
 await page.route('**/api/processing/actions',async route=>{
  const body=route.request().postDataJSON();
  if(body.action==='split'){sent.push(body);if(sent.length===1){expect((await route.fetch()).status()).toBe(200);await route.abort('failed');return;}}
  await route.continue();
 });
 await card(page,root.id).getByRole('button',{name:de.qSplit}).click();
 await page.getByLabel(de.qFirst).fill('22');await expect(page.getByRole('dialog')).toContainText('8 Paar');
 await page.getByRole('button',{name:de.qConfirm}).click();
 await expect(page.getByText(de.qUnknown,{exact:false})).toBeVisible();
 await page.getByRole('navigation',{name:de.navigationLabel,exact:true}).locator('a[href="/operations"]').click();
 await page.getByRole('navigation',{name:de.navigationLabel,exact:true}).locator('a[href="/processing"]').click();
 await page.getByRole('button',{name:de.retry,exact:true}).click();await expect(page.getByText(de.qSaved)).toBeVisible();
 expect(sent).toHaveLength(2);expect(sent[1]).toEqual(sent[0]);
 const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin});
 try{
  await signIn(a,'processing',{navigate:false});await signIn(b,'processing2',{navigate:false});
  const parts=(await read(page,rs)).lots;
  expect(parts.map(l=>[l.part,l.quantity,l.assetNumber])).toEqual([[1,22,null],[2,8,null]]);
  await card(page,parts[0]!.id).getByRole('button',{name:de.qAssign}).click();
  await page.getByLabel(de.qEmployee).selectOption(accessFixture('processing').id);await page.getByRole('button',{name:de.qConfirm}).click();
  await expect(card(page,parts[0]!.id)).toContainText('TEST processing');
  await openQueue(b,rs);await card(b,parts[1]!.id).getByRole('button',{name:de.qClaim}).click();
  await b.getByRole('button',{name:de.qMine,exact:true}).click();await expect(b.getByTestId('queue-lot')).toHaveCount(1);await expect(b.getByTestId('queue-lot')).toContainText('8 Paar');
  await openQueue(a,rs);await a.getByRole('button',{name:de.qMine,exact:true}).click();await expect(a.getByTestId('queue-lot')).toContainText('22 Paar');
  await expect(card(page,parts[1]!.id)).toContainText('TEST processing2',{timeout:8500});
  await page.getByLabel(de.queueSearch).fill(rs);await page.getByLabel(de.queueSearch).press('Enter');
  await expect(page.getByTestId('queue-lot')).toHaveCount(2);
  const cast=page.getByTestId('batch-cast');
  await cast.locator('.atelier-lots button').filter({hasText:/8 Paar/}).click();
  const navigation=page.getByRole('navigation',{name:de.navigationLabel,exact:true});
  await navigation.locator('a[href="/operations"]').click();
  await expect(page).toHaveURL(/\/operations$/);
  await expect(cast).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/processing$/);
  await expect(page.getByLabel(de.queueSearch)).toHaveValue(rs);
  await expect(cast.getByRole('link',{name:de.atelierToCard})).toHaveAttribute('href','#queue-lot-'+parts[1]!.id);
  await page.screenshot({path:info.outputPath('parallel-de.png'),fullPage:true,animations:'disabled'});
  await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();await expect(page.getByText(ru.queueTitle,{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('parallel-ru.png'),fullPage:true,animations:'disabled'});
  await card(page,parts[0]!.id).getByRole('button',{name:ru.qTransfer}).click();await page.getByLabel(ru.qEmployee).selectOption(accessFixture('processing2').id);
  await expect(page.getByRole('button',{name:ru.qConfirm})).toBeDisabled();
  await page.getByLabel(ru.qReason).fill('Schichtwechsel');await page.getByRole('button',{name:ru.qConfirm}).click();
  await expect(card(page,parts[0]!.id)).toContainText('TEST processing2');
  await expect(a.getByTestId('queue-lot')).toHaveCount(0,{timeout:8500});await expect(b.getByTestId('queue-lot')).toHaveCount(2,{timeout:8500});
  await card(page,parts[0]!.id).getByRole('button',{name:ru.qHistory}).click();await expect(page.getByRole('dialog')).toContainText('Schichtwechsel');await expect(page.getByRole('dialog')).toContainText('TEST processing → TEST processing2');
  expect((await action(a,{action:'history',lotId:parts[0]!.id})).status()).toBe(409);
  await desk.bringToFront();
  const sum=desk.getByTestId('order-processing-summary');await expect(sum).toContainText(de.queueLots+': 2');await expect(sum).toContainText('30 Paar');await expect(sum).toContainText(de.queueAssigned+': 2',{timeout:8500});
 }finally{await Promise.all([a.close(),b.close(),desk.close()]);}
});

test('07.2 two masters submit the same visible free lot together; only one wins',async({page,browser})=>{
 await signIn(page,'management',{navigate:false});const order=await setup(page,'B2C',[{}]),rs=order.number!,lot=(await read(page,rs)).lots[0]!;
 expect((await action(page,{action:'split',lotId:lot.id,expectedVersion:0,commandId:randomUUID(),first:1,second:1})).status()).toBe(409);
 const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin});
 try{
  await signIn(a,'processing',{navigate:false});await signIn(b,'processing2',{navigate:false});
  const forbidden=await action(a,{action:'assign',lotId:lot.id,targetId:accessFixture('processing2').id,commandId:randomUUID(),expectedVersion:0});expect(forbidden.status()).toBe(403);
  expect((await action(page,{action:'assign',lotId:lot.id,targetId:accessFixture('admin').id,commandId:randomUUID(),expectedVersion:0})).status()).toBe(409);
  await Promise.all([openQueue(a,rs),openQueue(b,rs)]);
  let arrived=0,release!:()=>void;const barrier=new Promise<void>(resolve=>{release=resolve;});
  const results=await Promise.all([a,b].map(async p=>{
   await p.route('**/api/processing/actions',async route=>{if(++arrived===2)release();await barrier;await route.continue();});
   const response=p.waitForResponse(r=>r.url().endsWith('/api/processing/actions'));
   await card(p,lot.id).getByRole('button',{name:de.qClaim}).click();return (await response).status();
  }));
  expect([...results].sort()).toEqual([200,409]);const winner=results[0]===200?a:b,loser=results[0]===200?b:a;
  await expect(loser.getByText(de.qConflict,{exact:true})).toBeVisible();
  expect((await read(loser,rs)).total).toBe(0);const own=(await read(winner,rs)).lots[0]!;
  expect(own).toMatchObject({id:lot.id,mine:true,version:1});
  await winner.reload();await expect(card(winner,lot.id)).toContainText(own.assignee!);
  expect((await read(page,rs)).lots).toHaveLength(1);
 }finally{await Promise.all([a.close(),b.close()]);}
});

test('07.5 a manager sees and reassigns work after the responsible employee loses processing access',async({page,browser},info)=>{
 await signIn(page,'owner',{navigate:false});
 const order=await setup(page,'B2C',[{}]);
 const lot=(await read(page,order.number!)).lots[0]!;
 const previous=accessFixture('processing');
 await data(await action(page,{action:'assign',lotId:lot.id,expectedVersion:0,targetId:previous.id,commandId:randomUUID()}));
 const employees=await data<{employees:AccessEmployee[]}>(await page.request.get(accessOrigin+'/api/staff-access/employees'));
 const employee=employees.employees.find(row=>row.id===previous.id)!;
 const worker=await browser.newPage({baseURL:accessOrigin});
 try{
  await signIn(worker,'processing',{navigate:false});
  await openQueue(page,order.number!);
  const changed=await data<{employee:AccessEmployee}>(await accessCommand(page,'update-employee',{id:employee.id,displayName:employee.displayName,locale:employee.locale,active:true,roles:['Reception'],expectedVersion:employee.version,commandId:randomUUID()}));
  expect([401,403]).toContain((await post(worker,'processing','queue',{})).status());
  const row=card(page,lot.id);
  await expect(row.getByText(de.qReassignment)).toBeVisible({timeout:9000});
  await row.screenshot({path:info.outputPath('needs-reassignment-de.png'),animations:'disabled'});
  await row.getByRole('button',{name:de.qTransfer}).click();
  await page.getByLabel(de.qEmployee).selectOption(accessFixture('processing2').id);
  await page.getByLabel(de.qReason).fill('Zuständigkeit geändert');
  await page.getByRole('button',{name:de.qConfirm}).click();
  await expect(row).toContainText('TEST processing2');
  await expect(row.getByText(de.qReassignment)).toHaveCount(0);
  expect((await read(page,order.number!)).lots[0]).not.toHaveProperty('reassignmentRequired');
  await data(await accessCommand(page,'update-employee',{id:employee.id,displayName:employee.displayName,locale:employee.locale,active:employee.active,roles:employee.roles,expectedVersion:changed.employee.version,commandId:randomUUID()}));
  const saved=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));
  expect(saved).not.toContain(order.number!);expect(saved).not.toContain(lot.id);
  await page.getByRole('button',{name:de.accessSignOut,exact:true}).click();
  await expect(page.getByTestId('access-screen')).toBeVisible();
  await loginAfterLogout(page,'processing2');await page.goto('/processing');
  await expect(page.getByLabel(de.queueSearch)).toHaveValue('');
 }finally{await worker.close();}
});
