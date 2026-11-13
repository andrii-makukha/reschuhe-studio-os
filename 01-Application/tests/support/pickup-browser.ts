import type { Page, Locator } from '@playwright/test';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {BinaryBitmap,Code128Reader,HybridBinarizer,RGBLuminanceSource} from '@zxing/library';
import {startTestShift} from './shift-browser';
import {data,post} from './pricing-browser';
import type {QueuePage,QueueLot} from '../../src/processing/queue-contract';
import type {PickupOrder} from '../../src/pickup/pickup-contract';
import {german as de,type Dictionary} from '../../src/localization/dictionaries/german';

export const act=(page:Page,input:Record<string,unknown>)=>post(page,'processing','actions',input);
export const readBoard=(page:Page,orderId:string)=>act(page,{action:'pickup-order',orderId}).then(response=>data<PickupOrder>(response));
export const readQueue=(page:Page,number:string)=>post(page,'processing','queue',{query:number}).then(response=>data<QueuePage>(response));
export const desk=(page:Page)=>page.getByTestId('pickup-desk');
export const row=(page:Page,tag:string)=>desk(page).locator('[data-pickup-tag="'+tag+'"]');

export async function markReady(manager:Page, worker:Page, rs:string, initial:QueueLot) {
  await startTestShift(worker);
  await data(await act(worker,{action:'claim',lotId:initial.id,commandId:randomUUID(),expectedVersion:0}));
  for(const line of initial.services){
    for(const [i,action] of ['start','finish'].entries())await data(await act(worker,{action,commandId:randomUUID(),lotId:initial.id,lineId:line.lineId,expectedVersion:i,assignmentVersion:1}));
  }
  for(const [action,actor] of [['qc-submit',worker],['qc-pass',manager]] as const){
    const current=(await readQueue(manager,rs)).lots.find(l=>l.id===initial.id)!;
    await data(await act(actor,{action,commandId:randomUUID(),lotId:initial.id,assignmentVersion:1,expectedVersion:current.quality.version,scopeKey:current.quality.scopeKey}));
  }
}
export async function decodeInk(barcode:Locator,path?:string) {
  const {data:pixels,info}=await sharp(await barcode.screenshot({path,animations:'disabled'})).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});
  const source=new RGBLuminanceSource(new Uint8ClampedArray(pixels),info.width,info.height);
  return new Code128Reader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
}
export async function scan(page:Page,code:string,labels:Dictionary=de) {
  const input=desk(page).getByLabel(labels.puScanLabel);
  await input.fill('');
  await input.pressSequentially(code);await input.press('Enter');
}
