import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import type { ShiftView } from '../../src/shifts/shift-contract';
import { data, post } from './pricing-browser';
export const clock=(page:Page,body:Record<string,unknown>)=>post(page,'shifts','clock',body);
export const today=(page:Page,team=false)=>clock(page,{action:'view',team}).then(r=>data<ShiftView>(r));
export async function startTestShift(page:Page) {
  const current=await today(page);
  if(current.state!=='working')await data(await clock(page,{action:current.state==='off'?'start':'resume',expectedVersion:current.version,commandId:randomUUID()}));
}
