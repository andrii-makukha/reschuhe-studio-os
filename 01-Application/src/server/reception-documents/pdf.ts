import 'server-only';
import { AFRelationship, PDFDocument, PageSizes, type PDFPage } from 'pdf-lib';
import { pdfPalette } from '../pdf/palette';
import fontkit from '@pdf-lib/fontkit';
import { documentDate, documentMoney, type ReceptionDocument } from '@/reception-documents/contract';
import { documentText } from '@/reception-documents/text';
import { studioPdfAssets } from '../documents/pdf-assets';

import type { CorrectionSnapshot } from '@/invoice-archive/contract';
import { archiveText } from '@/invoice-archive/text';

interface CorrectionPrint {snapshot:CorrectionSnapshot; originalNumber:string; originalDate:number; originalPdf:Uint8Array}
export async function renderReceptionDocument(d: ReceptionDocument, correction?:CorrectionPrint) {
  const m=documentText[d.locale], money=(n:number)=>documentMoney(n,d.locale);
  const archive=archiveText[d.locale];
  const title=correction?archive.correction:m[d.kind], assets=studioPdfAssets(), doc=await PDFDocument.create({updateMetadata:false});
  doc.setTitle(title+' · '+d.number); doc.setAuthor(d.issuer.name); doc.setLanguage(d.locale);
  doc.setCreationDate(new Date(d.issuedAt)); doc.setModificationDate(new Date(d.issuedAt)); doc.registerFontkit(fontkit);
  const font=await doc.embedFont(assets.font,{subset:true});
  const {ink, green, muted, rule, highlight}=pdfPalette.receptionDocument;
  const [width,height]=PageSizes.A4, left=44, right=width-left;
  let page:PDFPage, y=0;
  function text(s:string,x:number,at:number,size=10,color=ink) {page.drawText(s,{x,y:at,size,font,color});}
  function align(s:string,at:number,size=10) {text(s,right-font.widthOfTextAtSize(s,size),at,size);}
  function line(at:number) {page.drawLine({start:{x:left,y:at},end:{x:right,y:at},color:rule,thickness:.7});}
  function pageStart() {
    page=doc.addPage(PageSizes.A4); page.drawSvgPath(assets.logo,{x:left-5,y:height-25,scale:.009,color:green});
    text('ReSchuhe Studio',left+36,height-47,14,green); align(d.number,height-45);
    line(height-64); y=height-98;
  }
  function space(h:number) {if(y-h<55) pageStart();}
  function wrap(s:string,size:number,limit:number) {
    const lines:string[]=[]; let current='';
    for(const word of s.split(/\s+/u)) {
      if(current && font.widthOfTextAtSize(current+' '+word,size)>limit){lines.push(current);current='';}
      if(current) current+=' ';
      for(const char of word) {
        if(current && font.widthOfTextAtSize(current+char,size)>limit){lines.push(current);current='';}
        current+=char;
      }
    }
    lines.push(current);return lines;
  }
  function paragraph(s:string,size=10,color=ink) {
    for(const part of wrap(s,size,right-left)){space(size+6);text(part,left,y,size,color);y-=size+6;}
  }
  function amount(label:string, cents:number, strong=false) {
    space(25); if(strong)page.drawRectangle({x:left-5,y:y-7,width:right-left+10,height:24,color:highlight});
    text(label,left,y,strong?12:10,strong?green:muted);align(money(cents),y,strong?13:10);y-=strong?31:19;
  }
  pageStart();paragraph(title,25,green);
  paragraph(m.issued+' · '+documentDate(d.issuedAt,d.locale),9,muted);
  paragraph(m.order+' · '+d.orderNumber+'     /     '+m.account+' · '+d.customerNumber,9,muted);
  if(correction){
    paragraph(archive.originalNumber+' · '+correction.originalNumber+'   /   '+archive.originalDate+' · '+documentDate(correction.originalDate,d.locale),9);
    if(correction.snapshot.previousNumber)paragraph(archive.previous+' · '+correction.snapshot.previousNumber,9);
  }
  y-=10;paragraph(d.issuer.name,12);paragraph(d.issuer.address);
  if(d.issuer.taxId)paragraph(m.taxId.replace(/\s*\(.*\)$/u,'')+' · '+d.issuer.taxId,9,muted);
  y-=9;paragraph(m.holder,9,muted);paragraph(d.payer,13);
  for(const part of d.address)paragraph(part);
  if(correction){
    y-=10;paragraph(archive.changed,14,green);
    for(const change of correction.snapshot.changes){
      const item=correction.snapshot.billing.lines.find(l=>l.id===change.lineId);
      paragraph(archive[change.field]+(item?' · '+(d.locale==='de'?item.nameDe:item.nameRu):''),10,green);
      const val=(s:string)=>change.field==='price'?money(Number(s)):s.replaceAll('\n',', ')||'—';
      paragraph(archive.before+' · '+val(change.before));paragraph(archive.after+' · '+val(change.after));
    }
    paragraph(archive.reason+' · '+correction.snapshot.reason);paragraph(archive.recordedBy+' · '+d.employee,9,muted);
  }
  y-=10;paragraph(m.items,14,green);line(y+3);y-=12;
  for(const item of d.lines){
    const rows=wrap(item.quantity+' × '+item.name,10,right-left-120);
    space(rows.length*16+8);align(money(item.grossCents),y);
    for(const part of rows){text(part,left,y);y-=16;}
    y-=4;
  }
  space(120); line(y+3);y-=16;amount(m.net,d.netCents);
  for(const tax of d.taxes)amount(m.vat+' '+(tax.rateBps/100).toLocaleString(d.locale)+' %',tax.taxCents);
  amount(m.gross,d.grossCents);amount(m.received,d.paidCents);amount(m.due,d.dueCents,true);
  if(d.source) {
    paragraph(m.amount+' · '+money(d.amountCents)+'   /   '+m[d.source]);
    paragraph(m.employee+' · '+d.employee,9,muted);
  }
  if(d.invoiceNumber) paragraph(m.invoiceRef+' · '+d.invoiceNumber);
  if(correction) {
    if(d.paidCents>d.grossCents)amount(archive.credit,d.paidCents-d.grossCents,true);
    paragraph(archive.attached,9,muted);
    await doc.attach(correction.originalPdf,correction.originalNumber+'.pdf',{mimeType:'application/pdf',description:archive.original,afRelationship:AFRelationship.Source});
  } else {
  if(d.paidCents>0 && d.dueCents>0)paragraph(m.partNote);
  if(d.dueCents>0) {
    paragraph(m.invoiceNote);
    if(d.issuer.iban) {
      paragraph(m.transfer+' · IBAN '+d.issuer.iban);paragraph(m.purpose+' · '+(d.invoiceNumber??d.number));
    } else paragraph(m.payAtStudio);
  } else paragraph(d.grossCents ? m.settledNote : m.noCharge);
  }
  const pages=doc.getPages();
  pages.forEach((p,i)=>{page=p;line(41);text('ReSchuhe Studio   ·   '+d.orderNumber,left,25,8,muted);align((i+1)+' / '+pages.length,25,8);});
  return Buffer.from(await doc.save());
}
