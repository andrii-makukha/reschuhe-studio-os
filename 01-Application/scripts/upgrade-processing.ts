import {correctionTables as invoiceCorrectionTables} from '../src/server/invoice-archive/schema';
import {receptionDocumentTables} from '../src/server/reception-documents/schema';
import {overheadTables} from '../src/server/costing/overhead-schema';
import {costTables} from '../src/server/costing/schema';
import {migrateToPickupMail,migrateToDocumentMail,migrateToOrderCards,migrateToInvoiceArchive,migrateToReceptionDocuments,migrateToOverheadVersion,migrateToDirectCostVersion,migrateToEquipmentVersion,migrateToStockCountVersion,migrateToServiceUseVersion,migrateToCatalogVersion,migrateToStockVersion,migrateToDryingVersion} from '../src/server/database/application-migrations';
import nextEnvironment from '@next/env';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { signingTables } from '../src/server/signing/schema';
import { settingsTables } from '../src/server/settings/schema';
import { shiftControlTables } from '../src/server/shifts/control-schema';
import { privacyTables } from '../src/server/passport/privacy-schema';
import { photoTables } from '../src/server/passport/schema';
import { timesheetTables } from '../src/server/shifts/timesheet-schema';
import { amendmentTables } from '../src/server/shifts/amendment-schema';
import { correctionTables } from '../src/server/shifts/correction-schema';
import { shiftTables } from '../src/server/shifts/schema';
import { aftercareTables } from '../src/server/pickup/aftercare-schema';
import { pickupTables } from '../src/server/pickup/schema';
import { getDataSettings, type DataSettings } from '../src/server/config/data-settings';
import { readAccessEnvironment, assertAccessEnvironmentLocation } from '../src/server/config/data-environment';
import { backupApplicationDatabase } from '../src/server/database/access-backup';
import { assertCompatibleApplicationSchema, migrateToSettingsVersion, migrateToRememberedSignIn, migrateToCustomerFeedback, migrateToMailboxChecks, migrateApplicationDatabase, migrateToGeneralWorkVersion, migrateToSigningVersion, migrateToPrivacyVersion, migrateToCameraVersion, migrateToWorkReviewVersion, migrateToCapacityVersion, migrateToDefectListsVersion, migrateToSingleInspectionVersion, migrateToHeicVersion, migrateToPassportVersion, migrateToTimesheetVersion, migrateToAmendmentVersion, migrateToCorrectionVersion, migrateToShiftsVersion, migrateToAftercareVersion, migrateToPickupVersion, migrateToQualityVersion, migrateToTreatmentVersion, migrateToResponsibilityVersion } from '../src/server/database/application-migrations';

function baseline(settings:DataSettings, from:4|5|6|7|8|9|10|11|12|13|14|15|16|17|18|19|20|21|22|23|24|25|26|27|28|29|30|31|32|33|34|35|36|37|38|39|40,verifyNewFields=false) {
 const env=readAccessEnvironment(settings),db=new Database(settings.databasePath,{readonly:true,fileMustExist:true});
 try{return db.transaction(()=>{
  const version=assertCompatibleApplicationSchema(db,env);
  if(![from,from+1].includes(version)||db.pragma('integrity_check',{simple:true})!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('INCOMPATIBLE_BASELINE');
  const added=from===40?[...shiftControlTables]:from===39?[...settingsTables]:from===38?['remembered_devices']:from===37?['customer_feedback']:from===36?['mailbox_checks']:from===35?['pickup_notice_orders','pickup_mail']:from===34?['document_mail']:from===33?['customer_order_cards']:from===32?invoiceCorrectionTables:from===31?receptionDocumentTables:from===30?overheadTables:from===29?costTables:from===28?['equipment_items','equipment_events']:from===27?[]:from===26?['stock_service_uses']:from===25?['stock_profiles']:from===24?['stock_materials','stock_movements']:from===23?['drying_places','drying_sessions']:from===22?['general_work_events']:from===21?signingTables:from===20?privacyTables:from===19?['camera_devices']:from===18?['work_reviews']:from===17?['express_norms','express_windows','express_bookings']:from===16?['visit_defects']:from>=14?[]:from===13?photoTables:from===12?timesheetTables:from===11?amendmentTables:from===10?correctionTables:from===9?shiftTables:from===8?aftercareTables:from===7?pickupTables:[from===4?'processing_events':from===5?'treatment_events':'quality_events'];
  if (from===16 && version===17 && verifyNewFields && db.prepare('SELECT 1 FROM visit_defects LIMIT 1').get()) throw Error('EXISTING_INSPECTION_CHANGED');
  const placeholders=added.map(()=>'?').join(',');
  const tables=db.prepare<string[],{name:string}>(`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT IN (${placeholders}) ORDER BY name`).all(...added);
  const hash=createHash('sha256');const counts:Record<string,number>={};
  for(const {name} of tables){
   const sql=from===27&&name==='stock_movements'?'SELECT id,material_id,version,delta,bottles,unit_cents,root_id,part,assignment_version,pairs,actor,at FROM stock_movements':from===25&&name==='drying_places'?"SELECT * FROM drying_places WHERE NOT(id='71f59585-e65b-47b7-8435-28d33edf791e' AND created_by IS NULL)":name==='schema_migrations'?'SELECT * FROM schema_migrations WHERE version<='+from:name==='application_metadata'?'SELECT singleton,dataset_id,environment,bootstrap_completed,created_at FROM application_metadata':'SELECT * FROM "'+name.replaceAll('"','""')+'"';
   const rows=db.prepare(sql).all().map(row=>{
    if(from===15 && name==='order_items'){
     const {defect_zone,defect_side,...historical}=row as Record<string,unknown>;
     if(version===16 && verifyNewFields && (defect_zone!==null || defect_side!==null))throw Error('EXISTING_INSPECTION_CHANGED');
     return JSON.stringify(historical);
    }
    return JSON.stringify(row);
   }).sort();counts[name]=rows.length;hash.update(name+'\0'+rows.join('\n')+'\0');
  }
  return {version,digest:hash.digest('hex'),counts};
 }).deferred();}finally{db.close();}
}
export async function upgradeProcessing(settings:DataSettings,kind:'development'|'test', from:4|5|6|7|8|9|10|11|12|13|14|15|16|17|18|19|20|21|22|23|24|25|26|27|28|29|30|31|32|33|34|35|36|37|38|39|40=4){
 assertAccessEnvironmentLocation(settings,kind);
 if(readAccessEnvironment(settings).environment!==kind)throw Error('WRONG_ENVIRONMENT');
 const before=baseline(settings,from);
 if(before.version===from+1)return {schemaBefore:before.version,schemaAfter:before.version,result:'existing'};
 const backup=await backupApplicationDatabase(settings);
 if(!backup.restoreVerified||backup.schemaVersion!==from||backup.datasetId!==readAccessEnvironment(settings).datasetId)throw Error('BACKUP_NOT_VERIFIED');
 const result=from===4?migrateToResponsibilityVersion(settings):from===5?migrateToTreatmentVersion(settings):from===6?migrateToQualityVersion(settings):from===7?migrateToPickupVersion(settings):from===8?migrateToAftercareVersion(settings):from===9?migrateToShiftsVersion(settings):from===10?migrateToCorrectionVersion(settings):from===11?migrateToAmendmentVersion(settings):from===12?migrateToTimesheetVersion(settings):from===13?migrateToPassportVersion(settings):from===14?migrateToHeicVersion(settings):from===15?migrateToSingleInspectionVersion(settings):from===16?migrateToDefectListsVersion(settings):from===17?migrateToCapacityVersion(settings):from===18?migrateToWorkReviewVersion(settings):from===19?migrateToCameraVersion(settings):from===20?migrateToPrivacyVersion(settings):from===21?migrateToSigningVersion(settings):from===22?migrateToGeneralWorkVersion(settings):from===23?migrateToDryingVersion(settings):from===24?migrateToStockVersion(settings):from===25?migrateToCatalogVersion(settings):from===26?migrateToServiceUseVersion(settings):from===27?migrateToStockCountVersion(settings):from===28?migrateToEquipmentVersion(settings):from===29?migrateToDirectCostVersion(settings):from===30?migrateToOverheadVersion(settings):from===31?migrateToReceptionDocuments(settings):from===32?migrateToInvoiceArchive(settings):from===33?migrateToOrderCards(settings):from===34?migrateToDocumentMail(settings):from===35?migrateToPickupMail(settings):from===36?migrateToMailboxChecks(settings):from===37?migrateToCustomerFeedback(settings):from===38?migrateToRememberedSignIn(settings):from===39?migrateToSettingsVersion(settings):migrateApplicationDatabase(settings),after=baseline(settings,from,true);
 if(after.version!==from+1||before.digest!==after.digest)throw Error('PRESERVATION_FAILED');
 return {schemaBefore:before.version,schemaAfter:after.version,result,restoredBackup:backup.restoreVerified,backupManifest:path.basename(backup.manifestPath),
  preservedTables:Object.keys(after.counts).length,previousRowsPreserved:true,integrity:'ok',foreignKeyViolations:0};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 try{if(process.argv.length!==2)throw Error('NO_ARGUMENTS');nextEnvironment.loadEnvConfig(process.cwd());console.info(JSON.stringify(await upgradeProcessing(getDataSettings(),'development')));}
 catch{console.error('Processing upgrade was not verified. Preserve the source and backup for review.');process.exitCode=1;}
}
