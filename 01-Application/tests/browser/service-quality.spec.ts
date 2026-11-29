import {expect, test, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {accessOrigin, sessionState, signIn} from '../support/access-browser';
import {data} from '../support/pricing-browser';
import {act} from '../support/pickup-browser';
import type {QualityReport} from '../../src/reports/service-quality-contract';
import {twoMarginWeeks} from '../support/service-margin-scenario';

async function qualityRequest(page: Page, input: Record<string,unknown>, endpoint = 'service-quality') {
  const session = await sessionState(page.request);
  return page.request.post(accessOrigin + '/api/' + endpoint, {
    headers: {Origin: accessOrigin, 'X-CSRF-Token': session.session?.csrfToken ?? session.loginCsrfToken}, data: input,
  });
}

test('manager traces service returns, customer reviews and a pickup complaint to their exact source orders', async ({page, browser}, info) => {
  test.setTimeout(155000);
  const worker = await browser.newPage({baseURL: accessOrigin});
  const reception = await browser.newPage({baseURL: accessOrigin});
  const admin = await browser.newPage({baseURL: accessOrigin});
  const board = page.getByTestId('quality-board');
  const openBoard = async () => {
    await page.goto('/operations');
    await page.getByTestId('quality-open').click();
    await expect(board).toBeVisible();
  };
  const serviceRow = (id: string) => board.locator('[data-testid="quality-service"][data-service-id="' + id + '"]');
  const concern = 'Der Schutz ließ am linken Schuh nach.';
  const praise = 'Die Schuhe waren rechtzeitig fertig.';
  const complaint = 'Die geklebte Stelle an der Ferse hat sich gelöst.';
  try {
    await signIn(page, 'management', {navigate:false});
    await openBoard();
    await expect(board.getByTestId('quality-service')).toHaveCount(0);
    const f = await twoMarginWeeks(page, worker);
    await signIn(reception, 'reception', {navigate:false});
    await signIn(admin, 'admin', {navigate:false});
    await reception.goto('/orders/' + f.later.id);
    await reception.getByTestId('feedback-open').click();
    await reception.getByTestId('feedback-service').selectOption(f.protection.id);
    await reception.getByTestId('feedback-theme').selectOption('result');
    await reception.getByTestId('feedback-sentiment').selectOption('negative');
    await reception.getByTestId('feedback-comment').fill(concern);
    await reception.getByTestId('feedback-save').click();
    await expect(reception.getByText(concern,{exact:true})).toBeVisible();
    const otherReview = {action:'record', orderId:f.earlier.id, commandId:randomUUID(), serviceId:null,
      theme:'timing', sentiment:'positive', comment:praise};
    const stored = await qualityRequest(reception, otherReview, 'customer-feedback');
    expect(stored.ok(), await stored.text()).toBe(true);
    const replay = await qualityRequest(reception, otherReview, 'customer-feedback');
    expect(replay.ok(), await replay.text()).toBe(true);
    const claim = await data<{code:string}>(await act(reception,{action:'aftercare-claim', commandId:randomUUID(),
      orderId:f.earlier.id, tag:f.earlier.lot.tag, reason:complaint, quantity:1, expectedCount:0}));

    const report = await data<QualityReport>(await qualityRequest(page, {action:'summary'}));
    expect(report.services[0]).toMatchObject({serviceId:f.protection.id,checked:2,returned:1,events:1});
    expect(report.services.find(row=>row.serviceId===f.care.id)).toMatchObject({checked:2,returned:0,events:0});
    expect(report.reviewCount).toBe(2);
    expect(report.claimCount).toBe(1);
    expect(report.reviewGroups).toEqual(expect.arrayContaining([
      {theme:'result',sentiment:'negative',count:1}, {theme:'timing',sentiment:'positive',count:1},
    ]));
    expect(report.reviews.find(review=>review.comment===concern)).toMatchObject({orderId:f.later.id,serviceId:f.protection.id});
    expect(report.reviews.find(review=>review.comment===praise)).toMatchObject({orderId:f.earlier.id,serviceId:null});
    expect(report.claims[0]).toMatchObject({id:claim.code,reason:complaint,outcome:null});
    for (const role of [worker, reception, admin]) {
      const denied = await qualityRequest(role,{action:'summary'});
      expect(denied.status()).toBe(403);
      expect(await denied.text()).not.toContain(concern);
      await role.goto('/operations');
      await expect(role.getByTestId('app-shell')).toBeVisible();
      await expect(role.getByTestId('quality-open')).toHaveCount(0);
    }
    await page.bringToFront();
    await page.setViewportSize({width:1440,height:1000});
    await openBoard();
    await expect(serviceRow(f.protection.id)).toContainText('Imprägnierung');
    await expect(serviceRow(f.care.id)).toContainText('Reinigung');
    await expect(serviceRow(f.protection.id)).toContainText(/50\s*%/);
    await expect(serviceRow(f.care.id)).toContainText(/0\s*%/);
    await expect(board.getByTestId('quality-review-link')).toHaveCount(2);
    await expect(board.getByTestId('quality-claim-link')).toHaveCount(1);
    await board.getByTestId('quality-sentiment').selectOption('negative');
    await board.locator('[data-testid="quality-theme"][data-theme="result"]').click();
    await expect(board.getByTestId('quality-review-link')).toHaveCount(1);
    await expect(board.getByText(concern,{exact:true})).toBeVisible();
    await expect(board.getByText(praise,{exact:true})).toHaveCount(0);
    await board.getByTestId('quality-sentiment').selectOption('all');
    await expect(board.getByTestId('quality-review-link')).toHaveCount(2);
    await serviceRow(f.protection.id).focus();
    await page.keyboard.press('Enter');
    await expect(board.getByTestId('quality-return-link')).toHaveCount(1);
    await page.screenshot({path:info.outputPath('quality-de.png'), fullPage:true, animations:'disabled'});
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await expect(serviceRow(f.protection.id)).toContainText('Защита');
    await expect(serviceRow(f.care.id)).toContainText('Чистка');
    await page.screenshot({path:info.outputPath('quality-ru.png'), fullPage:true, animations:'disabled'});

    async function follow(link: ReturnType<Page['getByTestId']>, id:string, number:string,
      query:'quality'|'feedback', selector:string, expected:string) {
      const href = await link.getAttribute('href');
      expect(href).toBeTruthy();
      const target = new URL(href!, accessOrigin);
      expect(target.pathname).toBe('/orders/'+id);
      expect(target.searchParams.get(query)).toBeTruthy();
      await link.click();
      await expect(page).toHaveURL(target.href);
      await expect(page.getByRole('heading',{name:number,exact:true})).toBeVisible();
      await expect(page.getByTestId(selector)).toContainText(expected);
      return href!;
    }
    const qcSource = await follow(board.getByTestId('quality-return-link'), f.later.id, f.later.number,
      'quality','order-quality-source','Schutz ungleichmäßig');
    await expect(page.getByTestId('order-quality-source')).toContainText('Schutz erneuern');
    await openBoard();
    const reviewFor = (orderId:string) => board.locator('[data-testid="quality-review-link"][href^="/orders/'+orderId+'?feedback="]');
    const reviewSource = await follow(reviewFor(f.later.id), f.later.id, f.later.number,
      'feedback','feedback-focused',concern);
    await openBoard();
    await follow(reviewFor(f.earlier.id),f.earlier.id,f.earlier.number,'feedback','feedback-focused',praise);
    await openBoard();
    const claimSource = await follow(board.getByTestId('quality-claim-link'),f.earlier.id,f.earlier.number,
      'quality','order-quality-source',complaint);
    await expect(page.getByTestId('order-quality-source')).toContainText(claim.code);
    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await openBoard();
    await expect(serviceRow(f.protection.id)).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.screenshot({path:info.outputPath('quality-mobile.png'),fullPage:true,animations:'disabled'});
    await writeFile(info.outputPath('quality-verification.json'),JSON.stringify({engine:info.project.name,
      version:browser.version(),protection:{returned:1,inspected:2},cleaning:{returned:0,inspected:2},
      reviewCount:2,claimCount:1,sourceOrders:{rework:f.later.number,negativeReview:f.later.number,
        positiveReview:f.earlier.number,claim:f.earlier.number},qcSource,reviewSource,claimSource,
      localized:['de','ru'],smallScreen:390,denied:['ProcessingEmployee','Reception','Admin']},null,2)+'\n');
  } finally {
    await Promise.all([worker.close(),reception.close(),admin.close()]);
  }
});
