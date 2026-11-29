import {describe,expect,it} from 'vitest';
import Database from 'better-sqlite3';
import {singleMailbox} from '../../src/document-mail/contract';
import {documentLetter,letterHtml} from '../../src/document-mail/letter';
import {activeSubmissions,envelope,visibleStatus} from '../../src/server/document-mail/order-mail';
import {failedStatus} from '../../src/server/document-mail/mailbox';

describe('document mail boundaries',()=>{
  it('keeps a single recipient and escapes the greeting in HTML',()=>{
    for(const address of ['lea@example.invalid','info+studio@example.de','büro@beispiel.de'])expect(singleMailbox(address)).toBe(true);
    for(const address of ['a@x.de, b@y.de','Name <a@x.de>','a@x.de\nb@y.de','one@x.de;other@y.de','a..b@x.de','a@.de'])expect(singleMailbox(address)).toBe(false);
    const to={address:'one@example.invalid',name:'Lea & <Anna>'};
    const doc={id:'1',kind:'confirmation' as const,number:'AB-01',locale:'de' as const,issuedAt:1,invoiceId:null};
    for(const locale of ['de','ru'] as const){
      const letter=documentLetter(locale,to,'RS-01',doc),html=letterHtml(locale,letter,doc.number);
      expect(html).toContain('Lea &amp; &lt;Anna&gt;');expect(html).not.toContain(to.name);
      expect(letter.text).toContain(to.name);expect(letter.text).toContain('AB-01.pdf');
      expect(letter.text).not.toMatch(/переведите|überweisen Sie|offenen Betrag/);
    }
  });
  it('shows only the current order contact and account mailbox, including for a club',()=>{
    const db=new Database(':memory:');
    try{
      db.exec(`CREATE TABLE orders(id,display_number,account_id,contact_id,kind);
      CREATE TABLE customer_accounts(id,email_raw); CREATE TABLE private_customers(account_id,display_name);
      CREATE TABLE organizations(account_id,name);CREATE TABLE organization_contacts(id,organization_id,status,email_raw,display_name);
      INSERT INTO customer_accounts VALUES ('club','office@example.invalid'),('else','else@example.invalid');
      INSERT INTO organizations VALUES ('club','Test Club');
      INSERT INTO orders VALUES ('order','RS-1','club','lead','B2B');
      INSERT INTO organization_contacts VALUES ('lead','club','active','lead@example.invalid','Team Lead'),
      ('other','club','active','other@example.invalid','Other'),('lead','else','active','outside@example.invalid','Outside');`);
      expect(envelope(db,'order').recipients.map(r=>r.address)).toEqual(['lead@example.invalid','office@example.invalid']);
      db.exec("UPDATE organization_contacts SET email_raw='Office@example.invalid' WHERE id='lead' AND organization_id='club'");
      expect(envelope(db,'order').recipients).toHaveLength(1);
      db.exec("UPDATE organization_contacts SET status='archived' WHERE id='lead' AND organization_id='club'");
      expect(envelope(db,'order').recipients).toEqual([{address:'office@example.invalid',name:'Test Club'}]);
    }finally{db.close();}
  });
  it('retains an uncertain handoff after disconnect or process restart',()=>{
    expect(failedStatus({responseCode:550})).toBe('failed');
    expect(failedStatus({code:'EAUTH'})).toBe('failed');
    expect(failedStatus({code:'ECONNECTION',command:'CONN'})).toBe('unknown');
    activeSubmissions.add('test');
    try{
      expect(visibleStatus('submitting','test','a','a')).toBe('submitting');
      expect(visibleStatus('submitting','test','a','b')).toBe('unknown');
    }finally{activeSubmissions.delete('test');}
    expect(visibleStatus('submitting','test','a','a')).toBe('unknown');
    expect(visibleStatus('accepted','test','a','b')).toBe('accepted');
  });
});
