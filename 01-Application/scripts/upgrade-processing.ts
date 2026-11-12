import nextEnvironment from '@next/env';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDataSettings, type DataSettings } from '../src/server/config/data-settings';
import { readAccessEnvironment, assertAccessEnvironmentLocation } from '../src/server/config/data-environment';
import { backupApplicationDatabase } from '../src/server/database/access-backup';
import { assertCompatibleApplicationSchema, migrateApplicationDatabase } from '../src/server/database/application-migrations';

function baseline(settings:DataSettings) {
 const env=readAccessEnvironment(settings),db=new Database(settings.databasePath,{readonly:true,fileMustExist:true});
 try{return db.transaction(()=>{
  const version=assertCompatibleApplicationSchema(db,env);
  if(![4,5].includes(version)||db.pragma('integrity_check',{simple:true})!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('INCOMPATIBLE_BASELINE');
  const tables=db.prepare<[],{name:string}>("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'processing_events' ORDER BY name").all();
  const hash=createHash('sha256');const counts:Record<string,number>={};
  for(const {name} of tables){
   const sql=name==='schema_migrations'?'SELECT * FROM schema_migrations WHERE version<=4':name==='application_metadata'?'SELECT singleton,dataset_id,environment,bootstrap_completed,created_at FROM application_metadata':'SELECT * FROM "'+name.replaceAll('"','""')+'"';
   const rows=db.prepare(sql).all().map(r=>JSON.stringify(r)).sort();counts[name]=rows.length;hash.update(name+'\0'+rows.join('\n')+'\0');
  }
  return {version,digest:hash.digest('hex'),counts};
 }).deferred();}finally{db.close();}
}
export async function upgradeProcessing(settings:DataSettings,kind:'development'|'test'){
 assertAccessEnvironmentLocation(settings,kind);
 if(readAccessEnvironment(settings).environment!==kind)throw Error('WRONG_ENVIRONMENT');
 const before=baseline(settings);
 if(before.version===5)return {schemaBefore:5,schemaAfter:5,result:'existing'};
 const backup=await backupApplicationDatabase(settings);
 if(!backup.restoreVerified||backup.schemaVersion!==4||backup.datasetId!==readAccessEnvironment(settings).datasetId)throw Error('BACKUP_NOT_VERIFIED');
 const result=migrateApplicationDatabase(settings),after=baseline(settings);
 if(after.version!==5||before.digest!==after.digest)throw Error('PRESERVATION_FAILED');
 return {schemaBefore:before.version,schemaAfter:after.version,result,restoredBackup:backup.restoreVerified,backupManifest:path.basename(backup.manifestPath),
  preservedTables:Object.keys(after.counts).length,previousRowsPreserved:true,integrity:'ok',foreignKeyViolations:0};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 try{if(process.argv.length!==2)throw Error('NO_ARGUMENTS');nextEnvironment.loadEnvConfig(process.cwd());console.info(JSON.stringify(await upgradeProcessing(getDataSettings(),'development')));}
 catch{console.error('Processing upgrade was not verified. Preserve the source and backup for review.');process.exitCode=1;}
}
