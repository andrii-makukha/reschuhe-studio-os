import 'server-only';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import type {Locale} from '@/localization/messages';
import type {MailStatus} from '@/document-mail/contract';
import {letterHtml,mailLogoCid,type studioLetter} from '@/document-mail/letter';
import type {DataSettings} from '../config/data-settings';
import {openAccessDatabase} from '../database/access-database';
import {activeSubmissions,type AttemptTable} from './order-mail';
import {failedStatus,transport,type sendingMailbox} from './mailbox';

export interface Submission {
  id:string; recipient:string; locale:Locale; letter:ReturnType<typeof studioLetter>;
  pdf?:{number:string;bytes:Buffer};
}
export async function submitMail(settings:DataSettings,instance:string,credential:Awaited<ReturnType<typeof sendingMailbox>>,
  table:AttemptTable,message:Submission) {
  const {id,recipient,locale,letter,pdf}=message, sender=credential.profile.address;
  activeSubmissions.add(id);
  let state:MailStatus='failed';
  try{
    const logo=readFileSync(path.join(settings.applicationRoot,'public','brand','reschuhe-mail-mark.png'));
    const smtp=transport(credential);
    try{
      const info=await smtp.sendMail({from:{name:'ReSchuhe Studio',address:sender},to:{name:'',address:recipient},
        messageId:'<'+id+'@'+sender.split('@')[1]+'>',subject:letter.subject,text:letter.text,html:letterHtml(locale,letter,pdf?.number),
        attachments:[...(pdf?[{filename:pdf.number+'.pdf',content:pdf.bytes,contentType:'application/pdf'}]:[]),
          {filename:'ReSchuhe.png',cid:mailLogoCid,content:logo,contentType:'image/png',contentDisposition:'inline'}]});
      state=info.accepted.length===1?'accepted':'unknown';
    }catch(error){state=failedStatus(error);}finally{smtp.close();}
  }finally{
    // A session can close after SMTP accepted the message. Finish only this reserved attempt.
    try{
      const connection=openAccessDatabase(settings);
      try{connection.sqlite.prepare("UPDATE "+table+" SET state=?,finished_at=? WHERE id=? AND instance=? AND state='submitting'").run(state,Date.now(),id,instance);}
      finally{connection.close();}
    }finally{activeSubmissions.delete(id);}
  }
}
