import 'server-only';
import {equipmentHistory,readEquipment,recordEquipmentEvent,registerEquipment} from './equipment';
import {recordStockCount} from './stock-count';
import {agreedServices} from '../processing/accepted-scope';
import {qualityHead} from '../processing/quality-state';
import {readWorkReview} from '../processing/work-review';
import {readDryingPlaces} from '../processing/drying-state';
import {readProfiles,editProfile} from './profiles';
import type {DataSettings} from '../config/data-settings';
import {openAccessDatabase} from '../database/access-database';
import {createStaffAccess} from '../staff-access/staff-access-service';
import {one,many,run,type Sqlite} from '../customer-workspace/customer-repository';
import {keys,uuid,address,fail,type Input} from '../processing/lot-request';
import {leafSource,quantity} from '../processing/leaves';
import type {Material,StockEntry} from '@/inventory/materials';

export function stockCards(db:Sqlite) {
  return many<Material>(db,`SELECT m.id,m.name,'ScarpaVapor '||p.code||' · '||p.title_ru labelRu,'ScarpaVapor '||p.code||' · '||p.title_de labelDe,m.product_code productCode,m.bottle_ml bottleMl,
    COALESCE(SUM(e.delta) FILTER(WHERE e.bottles IS NOT NULL),0) received,
    COALESCE(-SUM(e.delta) FILTER(WHERE e.root_id IS NOT NULL),0) used,
    COALESCE(SUM(e.delta) FILTER(WHERE e.count_reason IS NOT NULL),0) adjustment,
    (SELECT c.delta FROM stock_movements c WHERE c.material_id=m.id AND c.count_reason IS NOT NULL ORDER BY c.version DESC LIMIT 1) latestCountDelta,
    COALESCE(-SUM(e.delta) FILTER (WHERE u.quality_version=0),0) initialUse,
    COALESCE(-SUM(e.delta) FILTER (WHERE u.quality_version>0),0) reworkUse,
    COALESCE(SUM(e.delta),0) balance, COALESCE(MAX(e.version),0) version
    FROM stock_materials m LEFT JOIN stock_profiles p ON p.code=m.product_code LEFT JOIN stock_movements e ON e.material_id=m.id
    LEFT JOIN stock_service_uses u ON u.movement_id=e.id
    GROUP BY m.id ORDER BY m.name COLLATE NOCASE`);
}

function numberIn(value:unknown,min:number,max:number):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)return fail('INVALID_INPUT');
  return value;
}
interface Movement {
  id:string; material_id:string; version:number; actor:string; delta:number; bottles:number|null;
  unit_cents:number|null; root_id:string|null; part:number|null; assignment_version:number|null;
}

export function stockAction(settings:DataSettings,instance:string,token:string,input:Input,clock?:number) {
  const connection=openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    return db.transaction(()=>{
      const now=clock??Date.now(),{action,commandId,materialId}=input;
      const use=action==='material-use';
      const auth=createStaffAccess(settings,{runtimeInstanceId:instance,now:()=>now});
      const actor=auth.authorizeInTransaction(db,connection.environment.datasetId,token,(action==='inventory-view'||action==='equipment-fault'||action==='equipment-history')?'workspace:inventory':use?'stock:use':'stock:manage').employeeId;
      if(action==='inventory-view'){keys(input,['action']);return {profiles:readProfiles(db),cards:stockCards(db),places:readDryingPlaces(db),equipment:readEquipment(db,actor,now)};}
      if(action==='equipment-history')return equipmentHistory(db,input);
      if(action==='equipment-create')return registerEquipment(db,actor,input);
      if(action==='equipment-fault'||action==='equipment-repair')return recordEquipmentEvent(db,actor,now,input);
      if(action==='material-count')return recordStockCount(db,actor,now,input);
      if(action==='stock-history'){
        keys(input,['action','materialId']);
        if(typeof materialId!=='string'||!uuid.test(materialId))return fail('INVALID_INPUT');
        return many<StockEntry>(db,`SELECT e.at,e.delta,e.bottles,e.unit_cents cents,e.pairs,e.count_reason countReason,e.count_note countNote,e.counted,
          i.position,e.part,asset.display_number assetNumber,o.display_number orderNumber,a.display_name actor,r.name_de serviceDe,r.name_ru serviceRu,
          u.quality_version qualityVersion,q.reason returnReason FROM stock_movements e
          LEFT JOIN stock_service_uses u ON u.movement_id=e.id
          LEFT JOIN commercial_lines l ON l.id=u.line_id
          LEFT JOIN service_catalog_revisions r ON r.service_id=l.service_id AND r.version=l.service_version
          LEFT JOIN quality_events q ON q.root_id=e.root_id AND q.part=e.part AND q.version=u.quality_version
          JOIN employee_accounts a ON a.id=e.actor
          LEFT JOIN work_lots w ON w.id=e.root_id LEFT JOIN order_items i ON i.id=w.order_item_id
          LEFT JOIN assets asset ON asset.id=w.asset_id LEFT JOIN orders o ON o.id=w.order_id
          WHERE e.material_id=? ORDER BY e.version DESC LIMIT 50`,materialId);
      }
      if(typeof commandId!=='string'||!uuid.test(commandId))return fail('INVALID_INPUT');
      if(action==='material-profile')return editProfile(db,actor,commandId,input);
      const receipt={commandId,action};
      if(action==='material-create'){
        keys(input,['action','commandId','name','bottleMl','productCode']);
        const name=typeof input.name==='string'?input.name.trim().normalize('NFC'):'';
        const code=input.productCode;
        if(code!==null && (typeof code!=='string'||!one(db,'SELECT 1 FROM stock_profiles WHERE code=?',code)))return fail('INVALID_INPUT');
        const capacity=numberIn(input.bottleMl,1,100000);
        if(!name||name.length>120||/[\p{Cc}\p{Cf}]/u.test(name))return fail('INVALID_INPUT');
        const card=one<{id:string;name:string;bottle_ml:number;product_code:string|null;created_by:string}>(db,'SELECT * FROM stock_materials WHERE id=? OR name=? OR product_code=?',commandId,name,code);
        if(card){
          if(card.id!==commandId||card.name!==name||card.bottle_ml!==capacity||card.created_by!==actor||card.product_code!==code)return fail('CONFLICT');
        }else run(db,'INSERT INTO stock_materials VALUES(?,?,?,?,?,?)',commandId,name,capacity,code,actor,now);
        return {...receipt,materialId:commandId};
      }
      keys(input,['action','commandId','materialId','expectedVersion',...(use?['lotId','assignmentVersion','amount','lineId','qualityVersion']:['bottles','cents'])]);
      if(typeof materialId!=='string'||!uuid.test(materialId))return fail('INVALID_INPUT');
      const version=numberIn(input.expectedVersion,0,2147483646)+1;
      const card=one<{bottle_ml:number}>(db,'SELECT bottle_ml FROM stock_materials WHERE id=?',materialId);
      if(!card)return fail('NOT_AVAILABLE');
      const lot=use?address(input.lotId):null;
      const assignment=use?numberIn(input.assignmentVersion,1,2147483647):null;
      const bottles=use?null:numberIn(input.bottles,1,10000);
      const cents=use?null:numberIn(input.cents,0,100000000);
      const delta=use?-numberIn(input.amount,1,1000000000):card.bottle_ml*bottles!*100;
      const line=use?input.lineId:null;
      const cycle=use?input.qualityVersion:null;
      const prior=one<Movement>(db,'SELECT * FROM stock_movements WHERE id=?',commandId);
      if(prior){
        if(prior.actor!==actor||prior.material_id!==materialId||prior.version!==version||prior.delta!==delta||
           prior.bottles!==bottles||prior.unit_cents!==cents||prior.root_id!==(lot?.root??null)||prior.part!==(lot?.part??null)||
           prior.assignment_version!==assignment)return fail('CONFLICT');
        if(use){
          const saved=one<{line_id:string;quality_version:number}>(db,'SELECT line_id,quality_version FROM stock_service_uses WHERE movement_id=?',commandId);
          if(saved?saved.line_id!==line||saved.quality_version!==cycle:line!==undefined||cycle!==undefined)return fail('CONFLICT');
        }
        return {...receipt,materialId,version};
      }
      const head=one<{balance:number;version:number}>(db,'SELECT COALESCE(SUM(delta),0) balance,COALESCE(MAX(version),0) version FROM stock_movements WHERE material_id=?',materialId)!;
      if(head.version+1!==version)return fail('CONFLICT');
      let pairs:number|null=null;
      if(lot){
        const leaf=one<{qty:number;orderId:string;itemId:string}>(db,'SELECT o.id orderId,i.id itemId,'+quantity+' qty'+leafSource+
          " AND w.id=? AND slot.part=? AND e.to_id=? AND e.version=? AND w.unit='pair' AND handover.id IS NULL",lot.root,lot.part,actor,assignment);
        if(!leaf)return fail('NOT_AVAILABLE');
        if(typeof line!=='string'||!uuid.test(line)||typeof cycle!=='number'||!Number.isSafeInteger(cycle)||cycle<0)return fail('INVALID_INPUT');
        const services=agreedServices(db,leaf.orderId).get(leaf.itemId);
        if(!services?.some(s=>s.lineId===line))return fail('NOT_AVAILABLE');
        const headQc=qualityHead(db,lot.root,lot.part);
        if((headQc?.version??0)!==cycle)return fail('CONFLICT');
        if(headQc&&(headQc.kind!=='qc-return'||!(JSON.parse(headQc.selected) as string[]).includes(line)))return fail('NOT_AVAILABLE');
        const review=readWorkReview(db,lot.root,lot.part,actor);
        if(review&&review.kind!=='release')return fail('REVIEW_REQUIRED');
        if(head.balance+delta<0)return fail('STOCK_SHORT');
        pairs=leaf.qty;
      }
      run(db,`INSERT INTO stock_movements(id,material_id,version,delta,bottles,unit_cents,root_id,part,assignment_version,pairs,actor,at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,commandId,materialId,version,delta,bottles,cents,lot?.root??null,lot?.part??null,assignment,pairs,actor,now);
      if(use)run(db,'INSERT INTO stock_service_uses(movement_id,line_id,quality_version) VALUES(?,?,?)',commandId,line as string,cycle as number);
      return {...receipt,materialId,version};
    }).immediate();
  }finally{connection.close();}
}
