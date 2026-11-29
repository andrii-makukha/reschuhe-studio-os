import {expect, test, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile, readdir, rename, writeFile} from 'node:fs/promises';
import path from 'node:path';
import type {SystemHealthReport} from '../../src/reports/system-health-contract';
import type {MailView} from '../../src/document-mail/contract';
import {mailText} from '../../src/document-mail/text';
import {accessOrigin, sessionState, signIn} from '../support/access-browser';
import {agree, data, post, price, registered, service, tax} from '../support/pricing-browser';
import {documentApi} from '../support/document-browser';
import {takeAtelierBackup} from '../support/restored-atelier';

async function api(page:Page, route:string, body:object) {
  const session = await sessionState(page.request);
  return page.request.post(accessOrigin + '/api/' + route, {
    headers:{Origin:accessOrigin,'X-CSRF-Token':session.session?.csrfToken ?? session.loginCsrfToken},data:body,
  });
}
const summary = (page:Page) => api(page,'system-health',{action:'summary'}).then(r=>data<SystemHealthReport>(r));

test('management sees verified recovery, distinguishes unknown mail and tracks a failed document to resolution',async({page,browser},info)=>{
  test.setTimeout(165000);
  const root = process.env.RS_DATA_ROOT!;
  expect(path.basename(path.dirname(root))).toBe('.test-work');
  const mode = path.join(root,'mail-mode');
  const board = page.getByTestId('health-board');
  const backup = board.getByTestId('health-backup');
  const channel = (name:'B2C'|'B2B') => board.getByTestId('health-mail-'+name);
  const refresh = () => board.getByTestId('health-refresh').click();
  const opened = async () => {
    await page.goto('/operations');
    const entry = page.getByTestId('health-open');
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(board).toBeVisible();
  };
  const settledCapture = async (filename:string) => {
    await board.evaluate(async element => {
      const animations=element.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity);
      await Promise.allSettled(animations.map(a=>a.finished));
    });
    await page.screenshot({path:info.outputPath(filename),fullPage:true,animations:'disabled'});
  };
  const delivered = async () => (await readdir(root)).filter(n=>n.endsWith('.eml')).length;
  const reception = await browser.newPage({baseURL:accessOrigin});
  const master = await browser.newPage({baseURL:accessOrigin});
  const admin = await browser.newPage({baseURL:accessOrigin});
  try {
    expect((await api(page,'system-health',{action:'summary'})).status()).toBe(401);
    for (const [other,role] of [[reception,'reception'],[master,'processing'],[admin,'admin']] as const) {
      await signIn(other,role);
      await expect(other.getByTestId('health-open')).toHaveCount(0);
      expect((await api(other,'system-health',{action:'summary'})).status()).toBe(403);
    }
    await signIn(page,'management');
    await page.setViewportSize({width:1440,height:1000});
    await opened();
    await expect(backup).toHaveAttribute('data-state','unknown');
    await expect(channel('B2C')).toHaveAttribute('data-state','unknown');
    await expect(channel('B2B')).toHaveAttribute('data-state','unknown');
    const empty = await summary(page);
    expect(empty.backup.lastVerifiedAt).toBeNull();
    expect(empty.mail.issueCount).toBe(0);
    takeAtelierBackup();
    const dir=path.join(root,'Backups'), manifestFile=(await readdir(dir)).find(n=>n.endsWith('.manifest.json'))!;
    const manifest=JSON.parse(await readFile(path.join(dir,manifestFile),'utf8'));
    const verifiedAt=Date.parse(manifest.createdAt);
    expect(manifest.restoreVerified).toBe(true);
    await refresh();
    await expect(backup).toHaveAttribute('data-state','ok');
    expect((await summary(page)).backup.lastVerifiedAt).toBe(verifiedAt);
    expect((await summary(page)).storage.state).toBe('available');

    await data(await documentApi(page,{action:'save-issuer',version:0,name:'TEST Studio',address:'Testweg 2 Rosenheim',iban:'',taxId:'TEST'}));
    const offer=(await service(page)).receipt.entityId, vat=(await tax(page)).receipt.entityId;
    async function setup(kind:'B2C'|'B2B') {
      const order=await registered(reception,kind,[kind==='B2B'?{mode:'group',quantity:2}:{}]);
      const customerName='TEST Auftrag '+kind, recipient=kind.toLowerCase()+'@example.invalid';
      await data(await post(reception,'customer-workspace',kind==='B2B'?'update-organization':'update-private',{
        id:order.c.accountId,expectedVersion:order.c.version,commandId:randomUUID(),displayName:customerName,email:recipient,
        address:{street:'Testweg',houseNumber:'3',postalCode:'83022',city:'Rosenheim',countryCode:'DE'},
      }));
      const rate=await price(page,offer,vat,{kind});
      await agree(page,order.intake,offer,rate.entityId);
      const orderId=order.intake.id, documentId=randomUUID(),sender=kind==='B2C'?'private@example.invalid':'clubs@example.invalid';
      await data(await documentApi(page,{action:'issue',orderId,choice:'invoice',locale:'de',version:0,amount:0,
        source:null,reference:'',confirmed:false,commandId:documentId}));
      await data(await api(page,'document-mail',{action:'save-sender',channel:kind,previous:null,address:sender,
        host:'127.0.0.1',port:Number(process.env.RS_TEST_MAIL_PORT),username:kind==='B2C'?'test-private':'test-business',
        password:kind==='B2C'?'private-test-only':'business-test-only'}));
      const view=await data<MailView>(await api(reception,'document-mail',{action:'view',orderId}));
      expect(view.recipients).toHaveLength(1);
      return {orderId,number:order.intake.number!,documentId,sender,recipient:view.recipients[0]!.address,name:view.recipients[0]!.name};
    }
    const personal=await setup('B2C'), business=await setup('B2B');
    async function send(order:typeof personal,previous:string|null) {
      const commandId=randomUUID();
      await data(await api(reception,'document-mail',{action:'send',orderId:order.orderId,documentId:order.documentId,
        recipient:order.recipient,name:order.name,sender:order.sender,previous,locale:'de',commandId}));
      return commandId;
    }
    await data(await api(page,'document-mail',{action:'check-mailbox',orderId:business.orderId,sender:business.sender,
      locale:'de',commandId:randomUUID(),previous:null}));
    const control=(await summary(page)).mail.channels.find(c=>c.channel==='B2B')!;
    expect(control.lastCheckAcceptedAt).not.toBeNull();
    expect(control.lastAcceptedAt).toBeNull();
    await refresh();
    await expect(channel('B2B')).toHaveAttribute('data-state','unknown');
    await send(business,null);
    await writeFile(mode,'reject');
    const first=await send(personal,null);
    const failed=await summary(page);
    expect(failed.mail.issueCount).toBe(1);
    expect(failed.mail.issues[0]).toMatchObject({channel:'B2C',orderId:personal.orderId,kind:'document',state:'failed'});
    expect(failed.mail.channels.find(c=>c.channel==='B2C')?.lastFailureAt).toBeGreaterThan(0);
    expect(JSON.stringify(failed)).not.toContain('@example.invalid');
    await refresh();
    await expect(channel('B2B')).toHaveAttribute('data-state','ok');
    await expect(channel('B2C')).toHaveAttribute('data-state','attention');
    await expect(channel('B2C').locator('.sh-quantities dd')).toHaveText('1');
    const snapshot=path.join(dir,manifest.filename);
    await rename(snapshot,snapshot+'.held');
    try {
      await refresh();
      await expect(backup).toHaveAttribute('data-state','attention');
      const missing=(await summary(page)).backup;
      expect(missing).toMatchObject({issue:'missing',lastVerifiedAt:verifiedAt});
      expect(missing.detectedAt).not.toBeNull();
      await expect(board.getByTestId('health-attention').locator('.sh-tally b')).toHaveText('2');
      await settledCapture('health-de.png');
      await page.getByRole('button',{name:'Русский',exact:true}).click();
      await expect(backup).toHaveAttribute('data-state','attention');
      await settledCapture('health-ru.png');
    } finally {await rename(snapshot+'.held',snapshot);}
    const before=await delivered();
    await board.getByTestId('health-mail-issue').filter({hasText:personal.number}).getByTestId('health-issue-order').click();
    await expect(page).toHaveURL(new RegExp('/orders/'+personal.orderId+'[?#]'));
    await expect(page.getByTestId('order-mail').getByRole('region',{name:mailText.ru.history})).toContainText(mailText.ru.failed);
    expect(await delivered()).toBe(before);

    await writeFile(mode,'drop');
    const unclear=await send(personal,first);
    const ambiguous=await summary(page);
    expect(ambiguous.mail.issues[0]).toMatchObject({orderId:personal.orderId,state:'uncertain'});
    await opened();
    await expect(channel('B2C')).toHaveAttribute('data-state','attention');
    await data(await api(page,'document-mail',{action:'reconcile',orderId:personal.orderId,id:unclear,accepted:true}));
    await refresh();
    await expect(channel('B2C')).toHaveAttribute('data-state','ok');
    await expect(channel('B2B')).toHaveAttribute('data-state','ok');
    await expect(backup).toHaveAttribute('data-state','ok');
    const resolved=await summary(page), personalMail=resolved.mail.channels.find(c=>c.channel==='B2C')!;
    expect(resolved.mail.issueCount).toBe(0);
    expect(personalMail.lastFailureAt).toBe(failed.mail.channels.find(c=>c.channel==='B2C')!.lastFailureAt);
    expect(personalMail.lastAcceptedAt).toBeGreaterThan(0);
    expect(personalMail).toMatchObject({failed:0,uncertain:0});
    const observed=await delivered();
    await refresh();
    await expect(board.getByTestId('health-issue-order')).toHaveCount(0);
    expect(await delivered()).toBe(observed);
    await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'reduce'});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await settledCapture('health-mobile.png');
    await writeFile(info.outputPath('health-verification.json'),JSON.stringify({engine:info.project.name,version:browser.version(),
      unknownBackup:true,restoredAt:verifiedAt,missingArtifactDetected:true,controlSeparate:true,independentChannels:true,
      failureAt:personalMail.lastFailureAt,lastAcceptedAt:personalMail.lastAcceptedAt,sourceOrder:personal.number,
      uncertainResolved:true,openIssuesAfterResolution:resolved.mail.issueCount,readOnlyRefresh:true,
      rolesDenied:['Admin','Reception','ProcessingEmployee'],languages:['de','ru'],mobileWidth:390},null,2)+'\n');
  } finally {
    await writeFile(mode,'accept');
    await Promise.all([reception.close(),master.close(),admin.close()]);
  }
});
