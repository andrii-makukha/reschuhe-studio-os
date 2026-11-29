import Database from 'better-sqlite3';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {documentMailSchema} from '../../src/server/document-mail/schema';
import {pickupMailSchema} from '../../src/server/document-mail/pickup-schema';
import {mailboxCheckSchema} from '../../src/server/document-mail/check-schema';
import {activeSubmissions} from '../../src/server/document-mail/order-mail';
import {readMailHealth} from '../../src/server/system-health/mail-health';

let db: Database.Database;
const active = 'test-current-runtime';

beforeEach(()=>{
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE application_metadata(singleton INTEGER PRIMARY KEY, schema_version INTEGER);
    CREATE TABLE orders(id TEXT PRIMARY KEY,kind TEXT,display_number TEXT,lifecycle TEXT);
    CREATE TABLE employee_accounts(id TEXT PRIMARY KEY);
    CREATE TABLE work_lots(id TEXT PRIMARY KEY,order_id TEXT,order_item_id TEXT,asset_id TEXT,lifecycle TEXT);
    CREATE TABLE order_items(id TEXT,order_id TEXT);
    CREATE TABLE assets(id TEXT);
    CREATE TABLE processing_events(root_id TEXT,part INTEGER,kind TEXT,version INTEGER,to_id TEXT);
    CREATE TABLE pickup_tags(id INTEGER,root_id TEXT,part INTEGER);
    CREATE TABLE pickup_handovers(id INTEGER,tag_id INTEGER);
    INSERT INTO orders VALUES ('private','B2C','RS-PRIVATE','Accepted'),('club','B2B','RS-CLUB','Accepted');
    INSERT INTO employee_accounts VALUES ('staff');
    ${documentMailSchema}
    ${pickupMailSchema}
    ${mailboxCheckSchema}
  `);
});
afterEach(()=>{activeSubmissions.delete('inflight');db.close();});

function document(id: string, documentId: string, previous: string | null, runtime: string, at: number) {
  db.prepare(`INSERT INTO document_mail (id,order_id,document_id,kind,number,recipient,recipient_name,sender,
    locale,subject,body_text,pdf_hash,actor_id,created_at,instance,previous_id)
    VALUES (?,'private',?,'invoice','RE-X','contact@example.invalid','PRIVATE-CUSTOMER',
      'staff@example.invalid','de','PRIVATE-SUBJECT','PRIVATE-CONTENT',?,'staff',?,?,?)`)
    .run(id,documentId,'a'.repeat(64),at,runtime,previous);
}
function outcome(table:'pickup_mail'|'document_mail'|'mailbox_checks',id:string,state:'failed'|'accepted'|'unknown',at:number) {
  db.prepare('UPDATE '+table+' SET state=?, finished_at=? WHERE id=?').run(state,at,id);
}

describe('local mail evidence for management',()=>{
  it('has two distinct unknown channels before the first outcome',()=>{
    const health = readMailHealth(db,active);
    expect(health.channels.map(c=>c.channel)).toEqual(['B2C','B2B']);
    for (const channel of health.channels) {
      expect(channel).toMatchObject({lastAcceptedAt:null,lastCheckAcceptedAt:null,lastFailureAt:null,
        lastCheckFailureAt:null,pending:0,uncertain:0,waiting:0,failed:0});
    }
    expect(health.issues).toEqual([]);
  });

  it('keeps earlier failed outcomes while only unresolved leaves require attention and distinguishes orphaned attempts',()=>{
    document('first','invoice-1',null,active,10); outcome('document_mail','first','failed',12);
    document('second','invoice-1','first',active,20); outcome('document_mail','second','accepted',25);
    document('different-document','invoice-2',null,active,30); outcome('document_mail','different-document','failed',31);
    document('orphan','invoice-3',null,'stopped-runtime',40);
    document('inflight','invoice-4',null,active,45); activeSubmissions.add('inflight');
    document('interrupted','invoice-5',null,active,50); outcome('document_mail','interrupted','unknown',52);
    db.prepare("UPDATE document_mail SET state='checkedAccepted',reviewer_id='staff',reviewed_at=55 WHERE id='interrupted'").run();
    db.prepare(`INSERT INTO mailbox_checks(id,order_id,sender,locale,subject,body_text,actor_id,created_at,instance)
      VALUES('club-check','club','club@example.invalid','de','PRIVATE-SUBJECT','PRIVATE-CONTENT','staff',60,?)`).run(active);
    outcome('mailbox_checks','club-check','unknown',61);
    db.prepare("UPDATE mailbox_checks SET state='checkedFailed',reviewed_at=64,reviewer_id='staff' WHERE id='club-check'").run();
    let health = readMailHealth(db,active);
    expect(health.channels).toMatchObject([
      {channel:'B2C',failed:1,uncertain:1,pending:1,lastAcceptedAt:55,lastFailureAt:31,lastCheckFailureAt:null},
      {channel:'B2B',failed:1,pending:0,uncertain:0,lastAcceptedAt:null,lastFailureAt:null,lastCheckFailureAt:64},
    ]);
    expect(health.issues.map(i=>[i.id,i.state,i.at])).toEqual([
      ['club-check','failed',64],['orphan','uncertain',40],['different-document','failed',31],
    ]);
    expect(JSON.stringify(health)).not.toMatch(/example.invalid|PRIVATE-CUSTOMER|PRIVATE-CONTENT|PRIVATE-SUBJECT|test-current-runtime/);
    outcome('document_mail','inflight','accepted',70);
    document('retry','invoice-2','different-document',active,71);outcome('document_mail','retry','accepted',75);
    health = readMailHealth(db,active);
    expect(health.channels[0]).toMatchObject({lastAcceptedAt:75,lastFailureAt:31,failed:0,uncertain:1,pending:0});
    expect(health.issueCount).toBe(2);
  });

  it('includes an actionable readiness only while physical pairs remain, regardless of split parent tags',()=>{
    db.exec(`INSERT INTO work_lots VALUES ('lot','club','line',NULL,'Registered');
      INSERT INTO order_items VALUES ('line','club');
      INSERT INTO processing_events VALUES ('lot',0,'split',1,NULL);
      INSERT INTO pickup_tags VALUES (10,'lot',0),(11,'lot',1),(12,'lot',2);
      INSERT INTO pickup_handovers VALUES (1,11);
      INSERT INTO pickup_notice_orders(order_id,actor_id,ready_at,queued) VALUES ('club','staff',10,1);`);
    expect(readMailHealth(db,active).channels[1]).toMatchObject({pending:1,waiting:0});
    db.prepare("UPDATE pickup_notice_orders SET queued=0 WHERE order_id='club'").run();
    expect(readMailHealth(db,active)).toMatchObject({issueCount:1,issues:[{orderId:'club',kind:'readiness',state:'waiting',at:10}]});
    db.prepare(`INSERT INTO pickup_mail(id,order_id,recipient,recipient_name,sender,locale,subject,body_text,
      automatic,counts,snapshot,actor_id,created_at,instance) VALUES('notice','club','to@example.invalid','Client',
      'sender@example.invalid','de','Ready','Body',1,'[]',?,'staff',14,?)`).run('b'.repeat(64),active);
    outcome('pickup_mail','notice','failed',15);
    expect(readMailHealth(db,active)).toMatchObject({issueCount:1,issues:[{id:'notice',state:'failed',at:15}]});
    db.prepare('INSERT INTO pickup_handovers VALUES (2,12)').run();
    const collected = readMailHealth(db,active);
    expect(collected.issueCount).toBe(0);
    expect(collected.channels[1]).toMatchObject({lastFailureAt:15,waiting:0,failed:0});
  });

  it('caps disclosed order links while reporting the whole unresolved count',()=>{
    for (let n=0;n<33;n++) {
      document('id-'+n,'doc-'+n,null,active,n);
      outcome('document_mail','id-'+n,'failed',100+n);
    }
    const health=readMailHealth(db,active);
    expect(health.issueCount).toBe(33);
    expect(health.channels[0]?.failed).toBe(33);
    expect(health.issues).toHaveLength(30);
    expect(health.issues[0]?.at).toBe(132);
    expect(health.issues.at(-1)?.at).toBe(103);
  });
});
