import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { german as de } from '../../src/localization/dictionaries/german';
import type { CustomerMutationResult } from '../../src/customer-workspace/customer-contract';
import type { OrderDetail, OrderMutationResult, OrderReview } from '../../src/order-workspace/order-contract';
import type { PickupOrder } from '../../src/pickup/pickup-contract';
import type { QueuePage } from '../../src/processing/queue-contract';
import { accessFixture, accessOrigin, signIn } from '../support/access-browser';
import { act, desk, readBoard, readQueue, row } from '../support/pickup-browser';
import { acceptInput, add, agree, command, createDraft, data, get, post, price, service, tax } from '../support/pricing-browser';

const daysAhead = (days:number) => new Date(Date.now()+days*86_400_000).toISOString().slice(0,10);
const due = daysAhead(5);
const ordinaryDue = daysAhead(3);

async function intake(page: Page, kind: 'B2C'|'B2B', condition: string, shelf: string, setup?:()=>Promise<void>) {
  const customer = await data<CustomerMutationResult>(await post(page,'customer-workspace',
    kind === 'B2C' ? 'create-private' : 'create-organization',{commandId:randomUUID(),displayName:'TEST S02 '+kind}),201);
  const draft = await data<OrderMutationResult>(await post(page,'order-workspace','create-draft',
    {commandId:randomUUID(),accountId:customer.accountId,kind}),201);
  const id = draft.orderId;
  await page.goto('/orders/'+id);
  await page.getByTestId('order-item-add').click();
  if (kind==='B2B') {
    await page.getByTestId('order-item-mode').selectOption('group');
    await page.getByTestId('order-item-quantity').fill('30');
  }
  await page.getByTestId('shoe-manual').locator('summary').click();await page.getByTestId('order-field-category').fill('Кроссовки');
  await page.getByTestId('order-field-description').fill(kind==='B2C'?'Беговая пара':'Партия клуба');
  if (kind==='B2C') {
    await page.getByTestId('visit-note').locator('summary').click();await page.getByTestId('order-field-conditionNote').fill(condition);
    await page.getByTestId('defect-add').click();
    await page.getByTestId('defect-kind').selectOption('scratch');
    await page.getByTestId('defect-zone').selectOption('toe');
    await page.getByTestId('defect-side').selectOption('right');
  }
  await page.getByTestId('order-field-dueDate').fill(kind==='B2C'?ordinaryDue:due);
  await page.getByTestId('order-item-save').click();
  await page.getByTestId('order-review').click();
  const register = page.getByTestId('order-register');
  const shelfInput = page.getByTestId('intake-shelf-1');
  if (setup) {
    await expect(page.getByLabel(de.shelfZone)).toBeVisible();
    await expect(register).toBeDisabled();
    const emptyReview = await data<OrderReview>(await post(page,'order-workspace','review-order',{id}));
    const withoutShelf = await post(page,'order-workspace','register-order',{id,expectedVersion:emptyReview.versions.order,
      expectedCustomerVersion:emptyReview.versions.customer,reviewDigest:emptyReview.reviewDigest,commandId:randomUUID()});
    expect(withoutShelf.status()).toBe(400);
    await setup();
  }
  await expect(shelfInput).toBeVisible();
  await expect(register).toBeDisabled();
  if (kind==='B2B') {
    await shelfInput.fill(shelf);
    await expect(page.getByText(de.intakeMissingCondition,{exact:true})).toBeVisible();
    await expect(register).toBeDisabled();
    const incomplete = await data<OrderReview>(await post(page,'order-workspace','review-order',{id}));
    const noCondition = await post(page,'order-workspace','register-order',{id,commandId:randomUUID(),
      expectedVersion:incomplete.versions.order,expectedCustomerVersion:incomplete.versions.customer,
      reviewDigest:incomplete.reviewDigest,intakeShelves:{[incomplete.order.items[0]!.id]:shelf}});
    expect(noCondition.status()).toBe(400);
    await page.getByRole('button',{name:de.orderReviewBack,exact:true}).click();
    await page.getByTestId('order-item-edit').click();
    await page.getByTestId('visit-note').locator('summary').click();await page.getByTestId('order-field-conditionNote').fill(condition);
    await page.getByTestId('order-item-save').click();
    await page.getByTestId('order-review').click();
  }
  const order = () => post(page,'order-workspace','get-order',{id}).then(r=>data<OrderDetail>(r));
  const before = await order();
  const review = await data<OrderReview>(await post(page,'order-workspace','review-order',{id}));
  const invalid = await post(page,'order-workspace','register-order',{id,expectedVersion:review.versions.order,
    expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,commandId:randomUUID(),
    intakeShelves:{[before.items[0]!.id]:'P-9999'}});
  expect(invalid.status()).toBe(400);
  for (const unknown of ['A-16','B-17','A-00','B-1']) {
    const response = await post(page,'order-workspace','register-order',{id,expectedVersion:review.versions.order,
      expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,commandId:randomUUID(),
      intakeShelves:{[before.items[0]!.id]:unknown}});
    expect(response.status()).toBe(400);
  }
  const missing = await post(page,'order-workspace','register-order',{id,expectedVersion:review.versions.order,
    expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,commandId:randomUUID()});
  expect(missing.status()).toBe(400);
  expect((await order()).number).toBeNull();
  await page.getByLabel(de.shelfZone).selectOption('A');
  const number = page.getByLabel(de.shelfNumber);
  await expect(number.locator('option')).toHaveCount(16);
  await number.selectOption('A-15');
  await page.getByLabel(de.shelfZone).selectOption('B');
  await expect(number).toHaveValue('');
  await expect(register).toBeDisabled();
  await expect(number.locator('option')).toHaveCount(17);
  await page.getByLabel(de.shelfZone).selectOption(shelf[0]!);
  await number.selectOption(shelf);
  const request = page.waitForRequest(req=>req.url().endsWith('/register-order'));
  await register.click();
  await expect(page.getByTestId('order-number')).toHaveText(/^RS-/);
  await data(await post(page,'order-workspace','register-order',(await request).postDataJSON()));
  const saved = await order();
  const board = await readBoard(page,id);
  expect(board.lots).toHaveLength(1);
  expect(board.lots[0]).toMatchObject({quantity:kind==='B2C'?1:30,shelf:{name:shelf},placementVersion:1});
  expect(saved.items[0]?.conditionNote).toBe(condition);
  if (kind==='B2C') {expect(saved.items[0]?.assetNumber).toMatch(/^AS-/); expect(saved.items[0]).toMatchObject({defects:[{kind:'scratch',zone:'toe',side:'right'}]});}
  else expect(saved.items[0]?.assetNumber).toBeNull();
  return saved;
}

test('S02 intake assigns a shelf and condition, routes paid express, and moves eight of thirty',async({page,browser},info)=>{
  test.setTimeout(110000);
  await signIn(page,'management',{navigate:false});
  const reception = await browser.newPage({baseURL:accessOrigin});
  const worker = await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(reception,'reception',{navigate:false});
    await signIn(worker,'processing',{navigate:false});
    const original = 'A-15';
    const pair = await intake(reception,'B2C','Потёртость на носке правой полупары','B-16',async()=>{
      await page.goto('/orders');
      await desk(page).locator('summary').filter({hasText:de.puShelves}).click();
      await desk(page).getByText(de.shelfStandard+' · '+de.shelfLeft+' (15)',{exact:true}).click();
      await desk(page).getByRole('button',{name:de.puShelfLabel+' A-15',exact:true}).click();
      await expect(page.getByTestId('print-label-preview')).toContainText('A-15');
      await expect(page.getByTestId('print-label-preview')).toContainText(de.shelfLeft);
      await page.getByRole('dialog').getByRole('button',{name:de.close,exact:true}).click();
      await desk(page).getByLabel(de.puShelfName).fill('Приёмка');
      await desk(page).getByRole('button',{name:de.puNewShelf,exact:true}).click();
      await expect(desk(page).locator('.pu-feedback')).toContainText('P-0001');
    });
    const next = 'B-16';
    const group = await intake(reception,'B2B','Следы грунта на подошвах, потёртости на коже',original);
    const normal = await service(page,{nameDe:'Lederreinigung',nameRu:'Чистка кожи',descriptionRu:'Очистка верха и подошвы'});
    const extra = await service(page,{nameDe:'Expresszuschlag',nameRu:'Доплата за экспресс'});
    const standard = await service(page);
    const rule = (await tax(page)).receipt.entityId;
    const retail = await price(page,standard.receipt.entityId,rule,{amount:'20,00'});
    await agree(page,pair,standard.receipt.entityId,retail.entityId);
    const base = await price(page,normal.receipt.entityId,rule,{kind:'B2B',amount:'20,00'});
    const fee = await price(page,extra.receipt.entityId,rule,{kind:'B2B',amount:'4,00'});
    let draft = await createDraft(page,group);
    const item = group.items[0]!;
    draft = await add(page,group.id,draft.version,item.id,normal.receipt.entityId,base.entityId);
    const oneLine = (await get(page,group.id)).draft!.lines[0]!;
    const invalid = await command(page,'accept-pricing',{...await acceptInput(page,group.id),expressFeeLineIds:[oneLine.id]});
    expect(invalid.status()).toBe(409);
    expect((await get(page,group.id)).acceptance).toBeNull();
    await add(page,group.id,draft.version,item.id,extra.receipt.entityId,fee.entityId);
    await data(await command(page,'save-capacity',{action:'norm',serviceId:normal.receipt.entityId,unit:'pair',minutes:10,previous:null}));
    await data(await command(page,'save-capacity',{action:'window',id:randomUUID(),workerId:accessFixture('processing').id,start:due+'T09:00',end:due+'T14:00'}));
    const feeId = (await get(page,group.id)).draft!.lines.find(line=>line.service.serviceId===extra.receipt.entityId)!.id;
    await reception.goto('/orders/'+group.id);
    await reception.getByTestId('pricing-review').click();
    await reception.getByTestId('pricing-review-panel').getByText(de.expressPriority,{exact:true}).click();
    await reception.getByTestId('express-fee-1').selectOption(feeId);
    await reception.getByTestId('pricing-agreement-method').selectOption('phone');
    await reception.getByTestId('pricing-field-agreementParty').fill('Представитель клуба');
    await reception.getByTestId('pricing-field-agreementBasis').fill('Учебное согласование со сроком и доплатой');
    await reception.getByTestId('pricing-agreement-confirmed').check();
    await reception.getByTestId('pricing-accept').click();
    await expect(reception.getByTestId('pricing-accepted')).toBeVisible();
    const first = await data<QueuePage>(await post(page,'processing','queue',{limit:1}));
    expect(first.lots[0]).toMatchObject({orderNumber:group.number,quantity:30,condition:item.conditionNote,dueDate:due,
      express:true,expressPrice:{orderGrossCents:72000,surchargeCents:12000}});
    expect(first.lots[0]!.services.map(s=>s.lineId)).toEqual([oneLine.id]);
    const regular = (await readQueue(page,pair.number!)).lots[0]!;
    expect(regular.express).toBeUndefined();
    expect(regular.dueDate).toBe(ordinaryDue);
    expect(regular.dueDate! < due).toBe(true);
    await page.goto('/processing');
    await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const card = page.getByTestId('queue-lot').filter({hasText:group.number!});
    await expect(card.getByTestId('queue-express-price')).toContainText('720,00');
    await expect(card.getByTestId('queue-express-price')).toContainText('120,00');
    await expect(card.locator('time')).toHaveAttribute('datetime',due);
    await card.screenshot({path:info.outputPath('express-manager-ru.png'),animations:'disabled'});
    await worker.goto('/processing');
    const workCard = worker.getByTestId('queue-lot').filter({hasText:group.number!});
    await expect(workCard.getByTestId('queue-express')).toBeVisible();
    await expect(workCard.locator('time')).toHaveAttribute('datetime',due);
    await expect(workCard.getByTestId('queue-express-price')).toHaveCount(0);
    const projected = (await readQueue(worker,group.number!)).lots[0]!;
    expect(projected.shelf).toBe(original);
    expect(projected.express).toBe(true);
    expect(projected.expressPrice).toBeUndefined();
    expect(JSON.stringify(projected)).not.toMatch(/grossCents|surchargeCents|orderGrossCents|72000|12000/);
    expect(projected.services.map(s=>s.lineId)).toEqual([oneLine.id]);
    const root = first.lots[0]!;
    await data(await act(page,{action:'split',lotId:root.id,commandId:randomUUID(),expectedVersion:root.version,first:22,second:8}));
    const split = await readBoard(reception,group.id);
    expect(split.lots.map(l=>[l.quantity,l.shelf?.name])).toEqual([[22,original],[8,original]]);
    const small = split.lots[1]!;
    await reception.reload();
    await row(reception,small.tag).getByRole('button',{name:de.puMove,exact:true}).click();
    const dialog = reception.getByRole('dialog');
    await dialog.getByLabel(de.shelfZone).selectOption('B');
    await dialog.getByLabel(de.shelfNumber).selectOption(next);
    await dialog.getByRole('button',{name:de.qConfirm,exact:true}).click();
    await expect(row(reception,small.tag).locator('.pu-location')).toContainText(next);
    const stale = await act(reception,{action:'pickup-place',commandId:randomUUID(),orderId:group.id,tag:small.tag,
      expectedVersion:small.placementVersion,shelf:original});
    expect(stale.status()).toBe(409);
    await reception.reload();
    const board = await readBoard(reception,group.id);
    const locations = board.lots.map(l=>[l.quantity,l.shelf?.name]);
    expect(locations).toEqual([[22,original],[8,next]]);
    expect(board.lots[1]!.shelf?.code).toBe((await readBoard(reception,pair.id)).lots[0]!.shelf?.code);
    const scanned = await data<PickupOrder>(await act(reception,{action:'pickup-scan',tag:root.tag,orderId:group.id}));
    expect(scanned.replacements.sort()).toEqual(board.lots.map(l=>l.tag).sort());
    await reception.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    await expect(row(reception,small.tag).locator('.pu-location')).toContainText(next);
    await expect(desk(reception).locator('rs-readout').filter({hasText:/30/})).toBeVisible();
    await expect(desk(reception).locator('rs-readout[rolling]')).toHaveCount(0);
    await desk(reception).screenshot({path:info.outputPath('shelves-ru.png'),animations:'disabled'});
    const after = await get(page,group.id);
    expect(after.acceptance!.snapshot.calculation.grossCents).toBe(72000);
    await writeFile(info.outputPath('intake-result.json'),JSON.stringify({browser:info.project.name,pair:pair.number,
      asset:pair.items[0]!.assetNumber,club:group.number,due,locations,orderGrossCents:72000,surchargeCents:12000,
      distinctCurrentTags:new Set(board.lots.map(l=>l.tag)).size,workerSeesPrices:false},null,2)+'\n');
  } finally { await reception.close(); await worker.close(); }
});
