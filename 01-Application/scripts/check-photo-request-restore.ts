// A restored candidate stays offline until its privacy ledger matches the latest trusted copy.
import Database from 'better-sqlite3';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { signingTables } from '../src/server/signing/schema';
import { privacyTables } from '../src/server/passport/privacy-schema';

const [reference,candidate]=process.argv.slice(2);
if(!reference||!candidate||process.argv.length!==4||!path.isAbsolute(reference)||!path.isAbsolute(candidate)
  ||realpathSync(reference)===realpathSync(candidate))throw Error('TWO_DISTINCT_DATABASES_REQUIRED');
const db=new Database(candidate,{readonly:true,fileMustExist:true});
try {
  // Both paths are supplied locally by the operator. query_only also covers the attached database.
  db.pragma('query_only = ON');
  db.prepare('ATTACH DATABASE ? AS trusted').run(reference);
  db.transaction(()=>{
    for(const schema of ['main','trusted']){
      if(db.pragma(schema+'.integrity_check',{simple:true})!=='ok'||db.prepare('PRAGMA '+schema+'.foreign_key_check').all().length)throw Error('INVALID_DATABASE');
    }
    const queries=[
      'SELECT dataset_id,environment,schema_version FROM DB.application_metadata WHERE singleton=1 AND schema_version>=21',
      ...(db.pragma('main.user_version',{simple:true}) as number >= 22 ? signingTables.map(table=>'SELECT * FROM DB.'+table) : []),
      ...privacyTables.map(table=>'SELECT * FROM DB.'+table),
      `SELECT c.id,c.code,c.reason,c.opened_at,d.outcome,d.decided_at,t.root_id FROM DB.aftercare_claims c
       LEFT JOIN DB.aftercare_decisions d ON d.claim_id=c.id JOIN DB.pickup_handovers h ON h.id=c.handover_id
       JOIN DB.pickup_tags t ON t.id=h.tag_id WHERE t.root_id IN (SELECT visit_id FROM DB.photo_requests)`,
      `SELECT p.id,p.visit_id,p.asset_id,p.order_id,p.original_hash,p.display_hash,p.thumb_hash
       FROM DB.visit_photos p JOIN DB.photo_request_items i ON i.photo_id=p.id`
    ];
    if(!db.prepare(queries[0]!.replaceAll('DB.','main.')).get())throw Error('PRIVACY_SCHEMA_REQUIRED');
    for(const query of queries){
      const a=query.replaceAll('DB.','main.'),b=query.replaceAll('DB.','trusted.');
      if(db.prepare('SELECT 1 FROM ('+a+' EXCEPT '+b+') LIMIT 1').get()||
         db.prepare('SELECT 1 FROM ('+b+' EXCEPT '+a+') LIMIT 1').get())throw Error('PRIVACY_LEDGER_MISMATCH');
    }
  })();
  console.log('PRIVACY_LEDGER_VERIFIED');
}finally{db.close();}
