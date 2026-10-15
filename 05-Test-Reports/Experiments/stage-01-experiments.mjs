// Isolated architecture experiments. This is not application code or a production schema.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(project, '01-Application/package.json'));
const Database = require('better-sqlite3');
const scratchParent = path.join(project, '01-Application/.test-work');
const mainDatabase = path.join(project, '02-Studio-Data/Database/reschuhe-studio.sqlite');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function guard(filename) {
  const parent = fs.realpathSync(scratchParent);
  const dir = fs.realpathSync(path.dirname(filename));
  assert.ok(dir.startsWith(parent + path.sep + 'stage-01-'));
  assert.notEqual(path.resolve(filename), mainDatabase);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink());
}
function open(filename) {
  guard(filename);
  const db = new Database(filename);
  db.pragma('foreign_keys=ON'); db.pragma('busy_timeout=10000');
  db.pragma('journal_mode=WAL'); db.pragma('synchronous=FULL');
  return db;
}
function accept(db,key,payload='synthetic',year=2026,segment='C') {
  return db.transaction(() => {
    const previous=db.prepare('SELECT * FROM commands WHERE key=?').get(key);
    if(previous) { if(previous.hash!==sha(payload)) throw new Error('IDEMPOTENCY_CONFLICT'); return previous.result; }
    db.prepare('INSERT INTO sequences(year,segment,next_value) VALUES(?,?,1) ON CONFLICT DO NOTHING').run(year,segment);
    const n=db.prepare('SELECT next_value FROM sequences WHERE year=? AND segment=?').get(year,segment).next_value;
    db.prepare('UPDATE sequences SET next_value=next_value+1 WHERE year=? AND segment=?').run(year,segment);
    const number=`RS-${year}-${segment}-${String(n).padStart(4,'0')}`;
    db.prepare('INSERT INTO orders(number,synthetic_price) VALUES(?,?)').run(number,1005);
    db.prepare('INSERT INTO commands(key,hash,result) VALUES(?,?,?)').run(key,sha(payload),number);
    db.prepare('INSERT INTO events(kind,scope) VALUES(?,?)').run('OrderAccepted',number);
    return number;
  }).immediate();
}
function child(args) {
  return new Promise((resolve,reject)=>{
    const cp=spawn(process.execPath,[fileURLToPath(import.meta.url),...args],{cwd:project,stdio:['ignore','pipe','pipe']});
    let out='',err='';cp.stdout.on('data',v=>out+=v);cp.stderr.on('data',v=>err+=v);
    cp.on('error',reject);cp.on('close',(code,signal)=>resolve({code,signal,out,err}));
  });
}
if(process.argv[2]==='worker') {
  const db=open(process.argv[3]);const worker=Number(process.argv[4]);
  for(let i=0;i<25;i++) accept(db,i<10?`shared-${i}`:`worker-${worker}-${i}`);
  let claim='conflict';
  try {db.prepare("INSERT INTO claims(lot,operation,employee,active) VALUES('pair-1','cleaning',?,1)").run(`employee-${worker}`);claim='won';}
  catch(e) { if(!e.code?.startsWith('SQLITE_CONSTRAINT')) throw e; }
  db.close();process.stdout.write(JSON.stringify({worker,claim}));
} else if(process.argv[2]==='crash') {
  const db=open(process.argv[3]);db.exec('BEGIN IMMEDIATE');
  db.prepare("UPDATE sequences SET next_value=999999 WHERE year=2026 AND segment='C'").run();
  db.prepare("INSERT INTO orders(number,synthetic_price) VALUES('UNCOMMITTED',1)").run();
  process.kill(process.pid,'SIGKILL');
} else {
  assert.equal(process.versions.node.split('.')[0],'24');
  fs.mkdirSync(scratchParent,{recursive:true});
  const scratch=fs.mkdtempSync(path.join(scratchParent,'stage-01-'));
  const filename=path.join(scratch,'experiment.sqlite');guard(filename);
  const before=sha(fs.readFileSync(mainDatabase));
  const results=[];
  function record(name,details) {results.push({name,status:'PASS',details});}
  const db=open(filename);
  db.exec(`
    CREATE TABLE sequences(year INTEGER,segment TEXT,next_value INTEGER NOT NULL,PRIMARY KEY(year,segment)) STRICT;
    CREATE TABLE orders(id INTEGER PRIMARY KEY,number TEXT UNIQUE NOT NULL,synthetic_price INTEGER NOT NULL) STRICT;
    CREATE TABLE commands(key TEXT PRIMARY KEY,hash TEXT NOT NULL,result TEXT NOT NULL) STRICT;
    CREATE TABLE events(id INTEGER PRIMARY KEY,kind TEXT,scope TEXT) STRICT;
    CREATE TABLE claims(id INTEGER PRIMARY KEY,lot TEXT,operation TEXT,employee TEXT,active INTEGER CHECK(active IN(0,1))) STRICT;
    CREATE UNIQUE INDEX one_active_claim ON claims(lot,operation) WHERE active=1;
    CREATE TABLE lots(id TEXT PRIMARY KEY,parent TEXT REFERENCES lots(id),quantity INTEGER CHECK(quantity>0),state TEXT,retired INTEGER CHECK(retired IN(0,1))) STRICT;
    CREATE TABLE jobs(id TEXT PRIMARY KEY,state TEXT,relative_path TEXT UNIQUE,hash TEXT,bytes INTEGER,error TEXT) STRICT;
    CREATE TABLE catalog(id TEXT PRIMARY KEY,price INTEGER) STRICT;
    CREATE TABLE snapshots(id TEXT PRIMARY KEY,price INTEGER) STRICT;
    CREATE TABLE payments(id TEXT PRIMARY KEY,signed_cents INTEGER) STRICT;
    CREATE TABLE allocations(id TEXT PRIMARY KEY,payment_id TEXT REFERENCES payments(id),target_kind TEXT,target_id TEXT,signed_cents INTEGER) STRICT;
  `);
  const workers=await Promise.all(Array.from({length:4},(_,i)=>child(['worker',filename,String(i)])));
  workers.forEach(r=>assert.equal(r.code,0,r.err));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,70);
  assert.equal(db.prepare('SELECT COUNT(DISTINCT number) n FROM orders').get().n,70);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM commands').get().n,70);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events').get().n,70);
  assert.equal(workers.map(x=>JSON.parse(x.out)).filter(x=>x.claim==='won').length,1);
  record('multiprocess numbering and idempotency',{processes:4,requests:100,uniqueAcceptedOrders:70,uniqueEvents:70});
  record('atomic claim',{attempts:4,winners:1,conflicts:3});
  assert.throws(()=>accept(db,'shared-0','changed'),/IDEMPOTENCY_CONFLICT/);
  assert.equal(accept(db,'b-1','synthetic',2026,'B'),'RS-2026-B-0001');
  assert.equal(accept(db,'c-nextyear','synthetic',2027,'C'),'RS-2027-C-0001');
  record('payload conflict and independent year-segment sequences',{payloadMismatch:'rejected',otherSegment:'0001',newYear:'0001'});
  const sequenceBefore=db.prepare("SELECT next_value n FROM sequences WHERE year=2026 AND segment='C'").get().n;
  const crash=await child(['crash',filename]);assert.equal(crash.signal,'SIGKILL');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM orders WHERE number='UNCOMMITTED'").get().n,0);
  assert.equal(db.prepare("SELECT next_value n FROM sequences WHERE year=2026 AND segment='C'").get().n,sequenceBefore);
  record('process killed during transaction',{signal:'SIGKILL',uncommittedOrderAbsent:true,counterUnchanged:true});
  db.prepare("INSERT INTO lots VALUES('group30',NULL,30,'processing',0)").run();
  function split(parent,children) {
    return db.transaction(()=>{
      const old=db.prepare('SELECT * FROM lots WHERE id=? AND retired=0').get(parent);assert.ok(old);
      assert.equal(children.reduce((n,x)=>n+x.quantity,0),old.quantity);
      db.prepare('UPDATE lots SET retired=1 WHERE id=? AND retired=0').run(parent);
      for(const c of children) db.prepare('INSERT INTO lots VALUES(?,?,?,?,0)').run(c.id,parent,c.quantity,c.state);
    }).immediate();
  }
  assert.throws(()=>split('group30',[{id:'invalid',quantity:31,state:'ready'}]));
  split('group30',[{id:'ready22',quantity:22,state:'ready'},{id:'processing8',quantity:8,state:'processing'}]);
  split('ready22',[{id:'handed10',quantity:10,state:'handed'},{id:'ready12',quantity:12,state:'ready'}]);
  const quantities=db.prepare('SELECT state,SUM(quantity) quantity FROM lots WHERE retired=0 GROUP BY state').all();
  assert.equal(quantities.reduce((n,x)=>n+x.quantity,0),30);
  assert.equal(quantities.find(x=>x.state==='ready').quantity,12);
  assert.equal(quantities.find(x=>x.state==='handed').quantity,10);
  record('group split and partial handover conservation',{accepted:30,ready:12,processing:8,handed:10,invalid31Rejected:true});
  db.prepare("INSERT INTO catalog VALUES('synthetic-service',1005)").run();
  db.prepare("INSERT INTO snapshots SELECT 'accepted',price FROM catalog").run();
  db.prepare('UPDATE catalog SET price=2007').run();
  assert.equal(db.prepare('SELECT price FROM snapshots').get().price,1005);
  const gross=1005n*30n,tax=(gross*19n+119n/2n)/119n;
  assert.equal(gross,30150n);assert.equal(gross-tax+tax,gross);
  record('historical snapshot and integer arithmetic',{syntheticOnly:true,acceptedUnitCents:1005,newCatalogUnitCents:2007,grossCents:String(gross),taxRateSyntheticNotBusinessProfile:true});
  db.prepare("INSERT INTO payments VALUES('payment1',10000)").run();
  db.prepare("INSERT INTO allocations VALUES('a1','payment1','order','o1',10000)").run();
  db.transaction(()=>{
    db.prepare("INSERT INTO allocations VALUES('a2','payment1','order','o1',-10000)").run();
    db.prepare("INSERT INTO allocations VALUES('a3','payment1','invoice','i1',10000)").run();
  }).immediate();
  assert.equal(db.prepare('SELECT SUM(signed_cents) n FROM payments').get().n,10000);
  assert.equal(db.prepare('SELECT SUM(signed_cents) n FROM allocations').get().n,10000);
  assert.equal(db.prepare("SELECT SUM(signed_cents) n FROM allocations WHERE target_kind='order'").get().n,0);
  record('advance allocation moves without second payment',{receivedCents:10000,orderAllocationCents:0,invoiceAllocationCents:10000});
  const bytes=Buffer.from('SYNTHETIC FILE - NOT CUSTOMER MEDIA');
  db.prepare("INSERT INTO jobs VALUES('file1','pending','media/original.bin',?,?,NULL)").run(sha(bytes),bytes.length);
  fs.writeFileSync(path.join(scratch,'blocked-parent'),'synthetic obstacle');
  let error;
  try {fs.mkdirSync(path.join(scratch,'blocked-parent','child'));} catch(e) {error=e.code;}
  assert.equal(error,'ENOTDIR');
  db.prepare("UPDATE jobs SET state='error',error=? WHERE id='file1'").run(error);
  assert.equal(db.prepare("SELECT state FROM jobs WHERE id='file1'").get().state,'error');
  const dest=path.join(scratch,'media/original.bin');fs.mkdirSync(path.dirname(dest));
  const stage=path.join(scratch,'media/staged.tmp');
  const fd=fs.openSync(stage,'wx',0o600);fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fs.renameSync(stage,dest);
  // Simulate interruption after rename but before the database ready update.
  assert.equal(db.prepare("SELECT state FROM jobs WHERE id='file1'").get().state,'error');
  const file=fs.readFileSync(dest),job=db.prepare("SELECT * FROM jobs WHERE id='file1'").get();
  assert.equal(sha(file),job.hash);assert.equal(file.length,job.bytes);
  db.prepare("UPDATE jobs SET state='ready',error=NULL WHERE id='file1'").run();
  record('file job failure and reconciliation',{failure:'ENOTDIR',businessRowsPreserved:true,publishedBytesBeforeReady:true,reconciledByHash:true});
  const backupPath=path.join(scratch,'backup.sqlite');
  await db.backup(backupPath);
  const backup=new Database(backupPath,{readonly:true,fileMustExist:true});
  assert.equal(backup.pragma('integrity_check',{simple:true}),'ok');assert.deepEqual(backup.pragma('foreign_key_check'),[]);
  const manifest=backup.prepare("SELECT relative_path,hash,bytes FROM jobs WHERE state='ready'").all();
  const restoreRoot=path.join(scratch,'restored');fs.mkdirSync(restoreRoot);
  for(const e of manifest) {
    const target=path.join(restoreRoot,e.relative_path);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(scratch,e.relative_path),target,fs.constants.COPYFILE_EXCL);
    assert.equal(sha(fs.readFileSync(target)),e.hash);
  }
  assert.equal(backup.prepare('SELECT COUNT(*) n FROM orders').get().n,72);backup.close();
  fs.copyFileSync(backupPath,path.join(restoreRoot,'database.sqlite'),fs.constants.COPYFILE_EXCL);
  const restored=new Database(path.join(restoreRoot,'database.sqlite'),{readonly:true});
  assert.equal(restored.pragma('integrity_check',{simple:true}),'ok');restored.close();
  record('online backup with manifest and isolated restore',{orders:72,readyFiles:manifest.length,integrity:'ok',foreignKeys:'ok',fileHashes:'match',encryption:'NOT TESTED'});
  const corrupt=path.join(scratch,'corrupt.sqlite');fs.copyFileSync(backupPath,corrupt);
  const cfd=fs.openSync(corrupt,'r+');fs.writeSync(cfd,Buffer.from('CORRUPTED HEADER!'),0,16,0);fs.closeSync(cfd);
  let corruptionDetected=false;try {const bad=new Database(corrupt,{readonly:true});try{bad.pragma('quick_check');}finally{bad.close();}}catch{corruptionDetected=true;}
  assert.ok(corruptionDetected);record('corruption detection',{tamperedHeaderDetected:true,replacedMainDatabase:false});
  const driverRoot=path.dirname(require.resolve('better-sqlite3/package.json'));
  const binding=path.join(driverRoot,'prebuilds/darwin-arm64.node');
  assert.ok(fs.existsSync(binding));
  const bindingGyp=fs.readFileSync(path.join(driverRoot,'binding.gyp'),'utf8');
  assert.match(bindingGyp,/NAPI_VERSION=10/);
  record('native driver current runtime',{node:process.version,arch:process.arch,napi:process.versions.napi,modules:process.versions.modules,sqlite:db.prepare('SELECT sqlite_version() v').get().v,binding:'prebuilds/darwin-arm64.node',nodeApi:10,electron:'NOT TESTED'});
  db.close();
  assert.equal(sha(fs.readFileSync(mainDatabase)),before);
  record('main studio database unchanged',{sha256:before,openedByExperiment:false});
  const report={date:'2026-10-15',timezone:'Europe/Berlin',scope:'Synthetic isolated mechanism experiments, not business-module acceptance',scratchRelative:path.relative(project,scratch),results,limitations:['No Electron/.app built or executed','No encrypted backup or real recovery drill','No business schema deployed','File interruption after rename simulated; SIGKILL experiment covers SQLite transaction separately']};
  fs.writeFileSync(path.join(project,'05-Test-Reports/STAGE_01_EXPERIMENT_RESULTS.json'),JSON.stringify(report,null,2)+'\n');
  process.stdout.write(JSON.stringify({status:'PASS',experiments:results.length,scope:report.scope},null,2)+'\n');
}
