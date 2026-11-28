import Database from 'better-sqlite3';
import {describe,expect,it} from 'vitest';
import {storeLayout,restoreLayout} from '../../src/server/order-card/photo-layout';
import {photoOptions} from '../../src/server/order-card/source';

describe('customer order card privacy and exact file preservation',()=>{
  it('keeps identical images from two positions as separate references without keeping a second copy of the image bytes',()=>{
    const image=Buffer.from([255,216,255,224,0,8,128,255,217]);
    const file=Buffer.concat([Buffer.from('head'),image,Buffer.from('mid'),image,Buffer.from('end')]);
    const stored=storeLayout(file,[{id:'first',bytes:image},{id:'second',bytes:image}]);
    expect(stored.layout.toString()).toBe('headmidend');
    expect(stored.slots).toEqual([{id:'first',offset:4},{id:'second',offset:7}]);
    expect(restoreLayout(stored.layout,stored.slots,()=>image,stored.hash)).toEqual(file);
    expect(()=>restoreLayout(stored.layout,stored.slots,()=>Buffer.from('changed'),stored.hash)).toThrow();
    expect(()=>storeLayout(file,[{id:'missing',bytes:Buffer.from('different frame')}])).toThrow();
  });
  it('respects an evidence refusal and withdrawal while keeping the marketing choice independent',()=>{
    const db=new Database(':memory:');
    try{
      db.exec(`CREATE TABLE orders(id,account_id); CREATE TABLE order_items(id,order_id,asset_id,position);
        CREATE TABLE work_lots(id,order_item_id,order_id,asset_id);
        CREATE TABLE visit_photos(id,visit_id,order_id,asset_id,stage,angle,original_hash,original_bytes,display_hash,display_bytes,thumb_hash,thumb_bytes,replaces,created_at);
        CREATE TABLE photo_request_items(photo_id); CREATE TABLE signing_issues(id,account_id);
        CREATE TABLE signed_customer_documents(issue_id,signed_data,received_at); CREATE TABLE customer_consent_withdrawals(issue_id,purpose,at);
        INSERT INTO orders VALUES('o','c');INSERT INTO order_items VALUES('i','o','a',1);INSERT INTO work_lots VALUES('v','i','o','a');
        INSERT INTO visit_photos VALUES('p','v','o','a','before','overall','',2,'',2,'',2,NULL,100);
        INSERT INTO signing_issues VALUES('s','c');`);
      const options=()=>photoOptions(db,'o','c');
      expect(options().photos).toHaveLength(1);
      const signed=db.prepare('INSERT INTO signed_customer_documents VALUES(?,?,?)');
      signed.run('s',JSON.stringify({evidence:false,marketing:true}),80);
      expect(options()).toEqual({photoRestricted:true,photos:[]});
      db.prepare('INSERT INTO signing_issues VALUES(?,?)').run('s2','c');
      signed.run('s2',JSON.stringify({evidence:true,marketing:false}),90);
      expect(options().photos).toHaveLength(1);
      db.exec("UPDATE visit_photos SET created_at=85");expect(options().photos).toHaveLength(0);
      db.exec("UPDATE visit_photos SET created_at=100");
      db.exec("INSERT INTO customer_consent_withdrawals VALUES('s2','marketing',99)");expect(options().photos).toHaveLength(1);
      db.exec("INSERT INTO customer_consent_withdrawals VALUES('s2','evidence',101)");expect(options().photoRestricted).toBe(true);
      db.exec("INSERT INTO signing_issues VALUES('s3','c')");signed.run('s3',JSON.stringify({evidence:true,marketing:false}),105);
      expect(options().photos).toHaveLength(0);
    }finally{db.close();}
  });
});
