import type {Locale} from '@/localization/messages';
import type {CustomerKind} from '@/customer-workspace/customer-contract';
import type {MailDocument,MailRecipient} from './contract';

const words = {
  de:{invoice:'Ihre Rechnung',confirmation:'Ihre Zahlungsbestätigung',correction:'Ihre Rechnungskorrektur',card:'Ihre Auftragskarte',
    invoiceBody:'Im Anhang finden Sie Ihre Rechnung. Den offenen Betrag und die Zahlungsinformationen finden Sie im PDF.',
    confirmationBody:'Im Anhang finden Sie die Bestätigung Ihrer Zahlung für diesen Auftrag.',
    correctionBody:'Im Anhang finden Sie die Korrektur zu Ihrer Rechnung. Die geänderten Angaben sind im PDF ausgewiesen.',
    cardBody:'Ihre Auftragskarte im Anhang fasst die vereinbarten Leistungen und den Zustand bei der Annahme zusammen.',
    hello:'Guten Tag',order:'Auftrag',reply:'Haben Sie Fragen zu Ihrem Auftrag? Antworten Sie einfach auf diese E-Mail.',
    closing:'Freundliche Grüße',signature:'Ihr ReSchuhe Studio'},
  ru:{invoice:'Ваш счёт',confirmation:'Подтверждение вашей оплаты',correction:'Исправление к вашему счёту',card:'Ваша карта заказа',
    invoiceBody:'Во вложении ваш счёт. В PDF указаны остаток к оплате и платёжные реквизиты.',
    confirmationBody:'Во вложении подтверждение вашей оплаты по этому заказу.',
    correctionBody:'Во вложении исправление к вашему счёту. В PDF указаны изменённые данные.',
    cardBody:'В карте заказа собраны согласованные услуги и состояние изделий на момент приёмки.',
    hello:'Здравствуйте',order:'Заказ',reply:'Если у вас есть вопросы по заказу, ответьте на это письмо.',
    closing:'С уважением,',signature:'Команда ReSchuhe Studio'},
} as const;
export function documentLetter(locale:Locale, recipient:MailRecipient, order:string, doc:MailDocument) {
  const m=words[locale],title=m[doc.kind], subject=title+' · '+doc.number+' · ReSchuhe Studio';
  return studioLetter(locale,recipient,order,title,subject,[m[(doc.kind+'Body') as 'invoiceBody'|'confirmationBody'|'correctionBody'|'cardBody']],doc.number);
}
export function mailboxCheckLetter(locale:Locale,channel:CustomerKind,order:string) {
  const title=locale==='ru'?'Контрольное письмо':'Testnachricht';
  const subject=title+' · '+channel+' · '+order+' · ReSchuhe Studio';
  const reference=(locale==='ru'?'Заказ ':'Auftrag ')+order;
  const paragraphs=[locale==='ru'?'Проверяем доставку с почты студии на её собственный адрес. Запись об отправке доступна в истории этого заказа.':
    'Mit dieser Nachricht prüfen wir die Zustellung an das eigene Studio-Postfach. Der Versand ist im Verlauf dieses Auftrags dokumentiert.'];
  const closing='ReSchuhe Studio';
  return {title,subject,reference,paragraphs,closing,text:[title,reference,...paragraphs,closing].join('\n\n')};
}
export function studioLetter(locale:Locale,recipient:MailRecipient,order:string,title:string,subject:string,body:string[],pdfNumber?:string) {
  const m=words[locale];
  const greeting=locale==='ru'?m.hello+', '+recipient.name+'!':m.hello+' '+recipient.name+',';
  const paragraphs=[greeting,...body,m.reply];
  const reference=m.order+' '+order, closing=m.closing+'\n'+m.signature;
  return {title,subject,reference,paragraphs,closing,
    text:[title,reference,...paragraphs,...(pdfNumber?[pdfNumber+'.pdf']:[]),closing].join('\n\n')};
}
function escape(value:string){return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]!);}
export const mailLogoCid='studio-mark@reschuhe.de';
export function letterHtml(locale:Locale,letter:ReturnType<typeof studioLetter>,number?:string) {
  const p=(s:string)=>'<p style="margin:0 0 18px">'+escape(s)+'</p>';
  return '<!doctype html><html lang="'+locale+'"><body style="margin:0;background:#f7f9f7;color:#171c1a;font:16px/1.6 Arial,sans-serif">'+
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">'+
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #dce6df;text-align:left">'+
    '<tr><td style="padding:20px 28px;background:#064e3b;color:#fff;font-size:22px;font-weight:bold"><img src="cid:'+mailLogoCid+'" width="36" height="36" alt="" style="vertical-align:middle;background:#fff;border-radius:6px"> <span style="vertical-align:middle">ReSchuhe Studio</span></td></tr>'+
    '<tr><td style="padding:26px 28px"><p style="color:#357a66;margin:0">'+escape(letter.reference)+'</p><h1 style="font-size:26px;line-height:1.2;margin:8px 0 24px">'+escape(letter.title)+'</h1>'+
    letter.paragraphs.map(p).join('')+(number?'<p style="padding:12px;background:#edf4ef">'+escape(number)+'.pdf</p>':'')+
    '<p style="margin-bottom:0">'+escape(letter.closing).replace('\n','<br>')+'</p></td></tr></table></td></tr></table></body></html>';
}
