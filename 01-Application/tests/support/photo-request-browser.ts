import { randomUUID } from 'node:crypto';
import { expect,type Page,type Locator,type Browser } from '@playwright/test';
import { post,data } from './pricing-browser';
import { act } from './pickup-browser';
import { takeAtelierBackup,openRestoredAtelier } from './restored-atelier';
import type { PhotoRequestRecord } from '../../src/passport/privacy-contract';
import type { PickupReceipt } from '../../src/pickup/pickup-contract';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

export async function checkPhotoReview(browser:Browser,manager:Page,desk:Page,worker:Page,admin:Page,panel:Locator,
  visitId:string,otherVisit:string,orderId:string,tag:string,photoIds:string[]){
  const privacy=(p:Page,fields:Record<string,unknown>)=>post(p,'passport','privacy',fields);
  const list=(visit:string)=>privacy(desk,{action:'list',visitId:visit}).then(r=>data<PhotoRequestRecord[]>(r));
  expect((await privacy(worker,{action:'list',visitId})).status()).toBe(403);
  expect((await privacy(admin,{action:'queue'})).status()).toBe(403);
  expect((await privacy(desk,{action:'queue'})).status()).toBe(403);

  await panel.getByRole('button',{name:ru.privacyTitle}).click();
  await panel.getByRole('button',{name:ru.privacyOpen}).click();
  await expect(panel.getByText(ru.privacyPending,{exact:true})).toBeVisible();
  const record=(await list(visitId))[0]!;
  expect(record.photos.map(p=>p.id).sort()).toEqual([...photoIds].sort());
  expect(await list(otherVisit)).toEqual([]);
  expect((await privacy(desk,{action:'open',visitId,commandId:record.id})).status()).toBe(200);
  expect((await privacy(desk,{action:'open',visitId,commandId:randomUUID()})).status()).toBe(409);
  const claim=await data<PickupReceipt>(await act(desk,{action:'aftercare-claim',orderId,tag,commandId:randomUUID(),quantity:1,expectedCount:0,reason:'TEST review'}));
  const decision={action:'decide',visitId,requestId:record.id,decision:'approve',version:0,reason:'TEST review',commandId:randomUUID()};
  expect((await privacy(desk,decision)).status()).toBe(403);
  expect((await privacy(manager,decision)).status()).toBe(409);
  expect((await privacy(manager,{...decision,visitId:otherVisit})).status()).toBe(409);
  await manager.goto('/settings?tab=staff');const queue=manager.getByTestId('privacy-queue');
  await expect(queue).toContainText(claim.code);
  const guidance=queue.locator('details').filter({has:queue.page().getByText(de.retentionHeading,{exact:true})});
  await guidance.locator('summary').click();await expect(guidance).toContainText(de.retentionPhotoRule.replace('{n}','90'));
  await expect(guidance).toContainText(de.retentionOrderRule.replace('{n}','12'));
  await expect(guidance).toContainText(de.retentionMailRule.replace('{n}','90'));
  await expect(guidance).toContainText(de.retentionBackupRule.replace('{n}','30'));
  // F65.2: no caption under a thumbnail; the caption is the hover tip.
  await queue.locator('article summary').click();await expect(queue.locator('.rs-photo-thumb[title*="V1 · vor der Pflege"]')).toHaveCount(1);
  await expect(queue.locator('.rs-photo-thumb[title*="V2 ·"]')).toHaveCount(0);
  // F65.2: the queue shows the small preview; the gallery loads the display size and closes with Esc.
  await expect(queue.locator('.rs-photo img').first()).toHaveJSProperty('naturalWidth',480);
  await queue.getByRole('button',{name:de.ppEnlarge}).first().click();
  await expect(queue.page().getByTestId('photo-gallery-image')).toHaveJSProperty('naturalWidth',560);
  await queue.page().keyboard.press('Escape');await expect(queue.page().getByTestId('photo-gallery')).toHaveCount(0);
  await queue.getByLabel(de.privacyReason).fill('TEST offene Reklamation');
  await queue.getByRole('button',{name:de.privacyDefer}).click();
  await expect(queue.getByText(de.privacyDeferred,{exact:true}).first()).toBeVisible();
  const older=takeAtelierBackup();
  await data(await act(manager,{action:'aftercare-close',commandId:randomUUID(),orderId,tag,claim:claim.code,outcome:'TEST abgeschlossen'}));
  await queue.getByRole('button',{name:de.accessReload}).click();
  await expect(queue.getByText(de.privacyRecheck,{exact:true})).toBeVisible();
  expect((await privacy(manager,decision)).status()).toBe(409);
  await queue.getByLabel(de.privacyReason).fill('TEST Prüfung abgeschlossen');
  await queue.getByRole('button',{name:de.privacyApprove}).click();
  await expect(queue).toContainText(de.privacyEmpty);
  expect((await list(visitId))[0]!.decisions.map(d=>[d.version,d.action,d.actor])).toEqual([[1,'defer','TEST management'],[2,'approve','TEST management']]);
  expect(await list(otherVisit)).toEqual([]);
  await expect(openRestoredAtelier(browser,older)).rejects.toThrow(/PRIVACY_LEDGER_MISMATCH/);
}
