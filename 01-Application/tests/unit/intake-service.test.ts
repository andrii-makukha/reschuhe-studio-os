import { randomBytes,randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach,beforeEach,describe,expect,it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { createCustomerWorkspace } from '../../src/server/customer-workspace/customer-service';
import { createOrderPricing } from '../../src/server/service-pricing/pricing-service';
import { createOrderWorkspace } from '../../src/server/order-workspace/order-service';
import { intakeAction,stageIntakePhoto,derivedCommand } from '../../src/server/intake/intake-service';
import { draftRoot } from '../../src/server/intake/intake-photos';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { changeSetting } from '../../src/server/settings/settings-store';
import { INTAKE_PHOTO_TTL_MS } from '../../src/intake/intake-contract';
import type { IntakeAcceptResult,IntakeContext,IntakeDraftView,IntakePairInput,IntakePhoto,IntakeSaveResult } from '../../src/intake/intake-contract';

// S11 / F65: the one-screen intake from the draft to the accepted order (owner decisions 13.12.2026).
const instance='intake-native';
let fixture:ReturnType<typeof createAccessTestRoot>,token:string;
const secret=()=>randomBytes(24).toString('base64url');
const act=<T>(input:Record<string,unknown>)=>intakeAction(fixture.settings,instance,token,input) as T;
const pair=(extra:Partial<IntakePairInput>={}):IntakePairInput=>({key:randomUUID(),itemId:null,assetId:null,type:'sneaker',brand:'Nike',model:'Air Max 90',size:'EU 42',colors:['white'],materials:['smooth'],conditions:['light'],defects:[],...extra});
function setting(key:string,value:unknown){const connection=openAccessDatabase(fixture.settings);try{const owner=(connection.sqlite.prepare("SELECT id FROM employee_accounts WHERE login='owner'").get() as {id:string}).id;changeSetting(connection.sqlite,owner,{key,value,expectedVersion:0,commandId:randomUUID()});}finally{connection.close();}}
function journal(){const connection=openAccessDatabase(fixture.settings);try{return connection.sqlite.prepare("SELECT event,reason FROM access_security_events WHERE event LIKE 'Intake%' ORDER BY rowid").all() as {event:string;reason:string}[];}finally{connection.close();}}

beforeEach(async()=>{
  fixture=createAccessTestRoot();
  const auth=createStaffAccess(fixture.settings,{runtimeInstanceId:instance}),password=secret();
  await auth.bootstrapAdministrator({login:'owner',displayName:'TEST owner',locale:'de',roles:['Admin','Management'],password});
  token=(await auth.login({login:'owner',password})).token;
  const pricing=createOrderPricing(fixture.settings,{runtimeInstanceId:instance});
  const tax=pricing.saveTaxConfiguration(token,{code:'TEST_VAT',expectedVersion:0,label:'TEST synthetic VAT',mode:'vat',rate:'19',reason:'TEST fixture only',active:true,commandId:randomUUID()});
  pricing.installStudioList(token,{commandId:randomUUID(),taxConfigurationId:tax.entityId});
});
afterEach(()=>fixture.cleanup());

describe('one-screen intake',()=>{
  function customer(){
    const customers=createCustomerWorkspace(fixture.settings,{runtimeInstanceId:instance});
    const receipt=customers.createPrivateCustomer(token,{displayName:`TEST private ${randomUUID()}`,commandId:randomUUID()});
    return receipt.accountId;
  }
  it('offers the published pair rates and an empty shelf plan',()=>{
    const context=act<IntakeContext>({action:'context'});
    expect(context.offers.map(offer=>offer.code)).toEqual(expect.arrayContaining(['RS_SHOE_S','RS_SHOE_M','RS_SHOE_L','RS_PROTECT']));
    expect(context.offers.every(offer=>offer.grossCents>0)).toBe(true);
    expect([context.serviceDays,context.capacity.standard,context.occupied]).toEqual([1,4,{}]);
    expect(context.drafts).toEqual([]);
  });

  it('keeps the draft, stages photos in the draft folder, accepts once and journals every photo',async()=>{
    const customerId=customer(),first=pair(),second=pair({type:'boots',brand:'',model:'',size:'40',colors:[],materials:['suede']}),unchosen=pair({type:''});
    const saved=act<IntakeSaveResult>({action:'save',orderId:null,expectedVersion:null,customerId,locale:'de',pairs:[first,second,unchosen]});
    expect(saved.items.map(item=>item.key)).toEqual([first.key,second.key]);
    const ids=new Map(saved.items.map(item=>[item.key,item.itemId]));
    // Saving the same pairs again writes nothing; the draft is listed among the unfinished intakes.
    const again=act<IntakeSaveResult>({action:'save',orderId:saved.orderId,expectedVersion:saved.version,customerId,locale:'de',pairs:[{...first,itemId:ids.get(first.key)},{...second,itemId:ids.get(second.key)}]});
    expect(again.version).toBe(saved.version);
    expect(act<IntakeContext>({action:'context'}).drafts).toMatchObject([{orderId:saved.orderId,pairs:2}]);
    expect(()=>act({action:'save',orderId:saved.orderId,expectedVersion:saved.version-1,customerId,locale:'de',pairs:[]})).toThrow('CONFLICT');

    const jpeg=await sharp({create:{width:120,height:80,channels:3,background:'#276149'}}).jpeg().toBuffer();
    const photo=await stageIntakePhoto(fixture.settings,instance,token,{orderId:saved.orderId,itemId:ids.get(first.key)},async()=>jpeg) as IntakePhoto;
    const removed=await stageIntakePhoto(fixture.settings,instance,token,{orderId:saved.orderId,itemId:ids.get(second.key)},async()=>jpeg) as IntakePhoto;
    expect(fs.existsSync(path.join(draftRoot(fixture.settings),saved.orderId,photo.id))).toBe(true);
    act({action:'discard-photo',orderId:saved.orderId,photoId:removed.id});
    expect(act<IntakeDraftView>({action:'draft',orderId:saved.orderId}).photos.map(entry=>entry.id)).toEqual([photo.id]);

    setting('shelves.capacity',{standard:4,shelves:{'A-02':0}});
    const context=act<IntakeContext>({action:'context'}),offer=(code:string)=>context.offers.find(entry=>entry.code===code)!;
    const services={[ids.get(first.key)!]:[offer('RS_SHOE_M').priceVersionId,offer('RS_PROTECT').priceVersionId],[ids.get(second.key)!]:[offer('RS_SHOE_L').priceVersionId]};
    const gross=offer('RS_SHOE_M').grossCents+offer('RS_PROTECT').grossCents+offer('RS_SHOE_L').grossCents;
    const body={action:'accept',commandId:randomUUID(),orderId:saved.orderId,expectedVersion:saved.version,locale:'de',shelves:{[ids.get(first.key)!]:'A-01',[ids.get(second.key)!]:'B-01'},
      services,agreementConfirmed:true,payment:{choice:'invoice'},expectedGrossCents:gross};
    // A changed total and a full shelf stop the acceptance before anything is registered.
    await expect(act<Promise<unknown>>({...body,commandId:randomUUID(),expectedGrossCents:gross+1})).rejects.toThrow('PRICE_CHANGED');
    await expect(act<Promise<unknown>>({...body,commandId:randomUUID(),shelves:{...body.shelves,[ids.get(first.key)!]:'A-02'}})).rejects.toThrow('SHELF_FULL');
    const accepted=await act<Promise<IntakeAcceptResult>>(body);
    expect(accepted).toMatchObject({orderId:saved.orderId,grossCents:gross,photos:'done',document:'not-ready'});
    expect(accepted.orderNumber).toMatch(/^RS-/);
    expect(accepted.assets).toHaveLength(2);
    expect(accepted.tags).toHaveLength(2);
    expect(accepted.due.date).toBe(context.due.date);
    // Repeating the same acceptance (a lost answer) registers, prices and copies nothing twice.
    expect(await act<Promise<IntakeAcceptResult>>(body)).toMatchObject({orderNumber:accepted.orderNumber,assets:accepted.assets,tags:accepted.tags,grossCents:gross});
    expect(fs.existsSync(path.join(draftRoot(fixture.settings),saved.orderId))).toBe(false);
    // The shelves now hold the pairs; the order is no longer an unfinished intake.
    const after=act<IntakeContext>({action:'context'});
    expect(after.occupied).toMatchObject({'A-01':1,'B-01':1});
    expect(after.drafts).toEqual([]);
    // A scanned AS number of a pair that is still in the studio does not open a second visit.
    expect(()=>act({action:'scan',code:accepted.assets[0]})).toThrow('ASSET_ACTIVE');
    expect(()=>act({action:'scan',code:'AS-999999'})).toThrow('NOT_AVAILABLE');
    const events=journal().map(row=>({event:row.event,...JSON.parse(row.reason) as Record<string,string>}));
    expect(events).toEqual([
      expect.objectContaining({event:'IntakePhotoStaged',photoId:photo.id}),
      expect.objectContaining({event:'IntakePhotoStaged',photoId:removed.id}),
      expect.objectContaining({event:'IntakePhotoDiscarded',photoId:removed.id,reason:'deleted'}),
      expect.objectContaining({event:'IntakePhotoDiscarded',photoId:photo.id,reason:'accepted'}),
    ]);
  });

  it('empties a cancelled draft with its photos',async()=>{
    const customerId=customer(),only=pair();
    const saved=act<IntakeSaveResult>({action:'save',orderId:null,expectedVersion:null,customerId,locale:'ru',pairs:[only]}),itemId=saved.items[0]!.itemId;
    const jpeg=await sharp({create:{width:40,height:40,channels:3,background:'#453322'}}).jpeg().toBuffer();
    await stageIntakePhoto(fixture.settings,instance,token,{orderId:saved.orderId,itemId},async()=>jpeg);
    const cancelled=act<{version:number}>({action:'cancel',orderId:saved.orderId,expectedVersion:saved.version});
    expect(cancelled.version).toBeGreaterThan(saved.version);
    expect(act<IntakeDraftView>({action:'draft',orderId:saved.orderId}).pairs).toEqual([]);
    expect(fs.existsSync(path.join(draftRoot(fixture.settings),saved.orderId))).toBe(false);
    expect(journal().at(-2)).toMatchObject({event:'IntakePhotoDiscarded'});
    expect(JSON.parse(journal().at(-2)!.reason)).toMatchObject({reason:'cancelled'});
    // F65.1: the cancel itself is journalled; the draft never took an order number, an AS number, a tag or a document.
    expect(journal().at(-1)!.event).toBe('IntakeCancelled');
    expect(JSON.parse(journal().at(-1)!.reason)).toEqual({orderId:saved.orderId,pairs:1,photos:1});
    const connection=openAccessDatabase(fixture.settings);
    try {
      const db=connection.sqlite,count=(sql:string)=>(db.prepare(sql).get() as {n:number}).n;
      expect(db.prepare('SELECT lifecycle,display_number number FROM orders WHERE id=?').get(saved.orderId)).toEqual({lifecycle:'Draft',number:null});
      expect([count('SELECT count(*) n FROM assets'),count('SELECT count(*) n FROM pickup_tags'),count('SELECT count(*) n FROM reception_documents')]).toEqual([0,0,0]);
    } finally { connection.close(); }
    // It leaves the order list and its search, is listed only under "Cancelled intakes", and cannot be filled again.
    const orders=createOrderWorkspace(fixture.settings,{runtimeInstanceId:instance});
    const listed=(input:Record<string,unknown>)=>orders.searchOrders(token,input).items.map(order=>order.id);
    for (const lifecycle of ['all','Draft']) expect(listed({lifecycle})).not.toContain(saved.orderId);
    expect(listed({lifecycle:'all',accountId:customerId})).toEqual([]);
    expect(orders.searchOrders(token,{lifecycle:'CancelledIntake'}).items).toMatchObject([{id:saved.orderId,cancelledIntake:true,number:null}]);
    expect(orders.getOrder(token,{id:saved.orderId}).cancelledIntake).toBe(true);
    expect(act<IntakeContext>({action:'context'}).drafts).toEqual([]);
    expect(()=>act({action:'save',orderId:saved.orderId,expectedVersion:cancelled.version,customerId,locale:'ru',pairs:[pair()]})).toThrow('NOT_AVAILABLE');
    // Removing the only pair on the intake screen is not a cancel: another pair is saved into the same draft.
    const kept=act<IntakeSaveResult>({action:'save',orderId:null,expectedVersion:null,customerId,locale:'ru',pairs:[pair()]});
    const emptied=act<IntakeSaveResult>({action:'save',orderId:kept.orderId,expectedVersion:kept.version,customerId,locale:'ru',pairs:[]});
    const refilled=act<IntakeSaveResult>({action:'save',orderId:kept.orderId,expectedVersion:emptied.version,customerId,locale:'ru',pairs:[pair()]});
    expect(refilled.orderId).toBe(kept.orderId);
    expect(listed({lifecycle:'Draft'})).toEqual([kept.orderId]);
    expect(listed({lifecycle:'CancelledIntake'})).toEqual([saved.orderId]);
    // A pair added to the cancelled draft in the order workspace makes it an ordinary draft again.
    const revived=orders.addItem(token,{id:saved.orderId,expectedVersion:cancelled.version,commandId:randomUUID(),mode:'new',unit:'pair',quantity:1,category:'footwear',description:'TEST pair',conditionNote:'TEST intake inspection'});
    expect(revived.version).toBeGreaterThan(cancelled.version);
    expect(listed({lifecycle:'CancelledIntake'})).toEqual([]);
    expect(listed({lifecycle:'Draft'}).sort()).toEqual([kept.orderId,saved.orderId].sort());
  });

  it('removes draft photos after 24 hours at the next use of the intake and journals them as expired',async()=>{
    const customerId=customer(),saved=act<IntakeSaveResult>({action:'save',orderId:null,expectedVersion:null,customerId,locale:'de',pairs:[pair()]});
    const jpeg=await sharp({create:{width:40,height:40,channels:3,background:'#453322'}}).jpeg().toBuffer();
    const fresh=await stageIntakePhoto(fixture.settings,instance,token,{orderId:saved.orderId,itemId:saved.items[0]!.itemId},async()=>jpeg) as IntakePhoto;
    const old=await stageIntakePhoto(fixture.settings,instance,token,{orderId:saved.orderId,itemId:saved.items[0]!.itemId},async()=>jpeg) as IntakePhoto;
    const file=path.join(draftRoot(fixture.settings),saved.orderId,old.id,'meta.json'),meta=JSON.parse(fs.readFileSync(file,'utf8')) as {at:number};
    fs.writeFileSync(file,JSON.stringify({...meta,at:meta.at-INTAKE_PHOTO_TTL_MS-1000}));
    act({action:'context'});
    expect(act<IntakeDraftView>({action:'draft',orderId:saved.orderId}).photos.map(photo=>photo.id)).toEqual([fresh.id]);
    const last=journal().at(-1)!;
    expect(last.event).toBe('IntakePhotoDiscarded');
    expect(JSON.parse(last.reason)).toMatchObject({photoId:old.id,reason:'expired'});
  });

  it('derives the same sub-commands for a repeated acceptance and different ones per step',()=>{
    const command=randomUUID();
    expect(derivedCommand(command,'register')).toBe(derivedCommand(command,'register'));
    expect(derivedCommand(command,'register')).not.toBe(derivedCommand(command,'draft'));
    expect(derivedCommand(command,'draft')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
