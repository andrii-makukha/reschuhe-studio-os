import 'server-only';
import { studioPdfAssets } from '../documents/pdf-assets';
import { PDFDocument, PageSizes, type PDFPage } from 'pdf-lib';
import { pdfPalette } from '../pdf/palette';
import fontkit from '@pdf-lib/fontkit';
import { timesheetText } from '@/shifts/timesheet-text';
import { sheetDate, sheetDuration, sheetStamp, sheetTime, type PeriodApproval, type TimesheetView } from '@/shifts/timesheet-contract';
import { berlinDate } from '@/shifts/berlin-calendar';
import { markText, planText } from '@/shifts/timesheet-marks';
import type { AccessLocale } from '@/staff-access/access-contract';

export async function renderTimesheet(view: TimesheetView, locale: AccessLocale, issue: PeriodApproval | null) {
  const m=timesheetText[locale], {logo,font:source}=studioPdfAssets();
  const doc=await PDFDocument.create({updateMetadata:false});
  const issuedAt=issue?.at??view.observedAt;
  doc.setTitle(m.title+' · '+view.first); doc.setAuthor('ReSchuhe Studio');
  doc.setCreationDate(new Date(issuedAt)); doc.setModificationDate(new Date(issuedAt)); doc.setLanguage(locale);
  doc.registerFontkit(fontkit);
  const font=await doc.embedFont(source,{subset:true});
  const {ink, emerald, muted, rule, mist}=pdfPalette.timesheet;
  const [width,height]=PageSizes.A4, left=42, right=width-left;
  let page: PDFPage, y=0;
  function text(s:string,x:number,at:number,size=9,color=ink) {
    page.drawText(s,{x,y:at,font,size,color});
  }
  function rightText(s:string,x:number,at:number,size=9) {
    text(s,x-font.widthOfTextAtSize(s,size),at,size);
  }
  function line(at:number) {page.drawLine({start:{x:left,y:at},end:{x:right,y:at},color:rule,thickness:.6});}
  function pageStart() {
    page=doc.addPage(PageSizes.A4);
    page.drawSvgPath(logo,{x:left-5,y:height-25,scale:.009,color:emerald});
    text('ReSchuhe Studio',left+35,height-47,12,emerald);
    rightText(issue?m.approved+'   /   '+m.version+' '+issue.version:m.draft,right,height-47);
    line(height-64);y=height-91;
  }
  function tableHeader() {
    page.drawRectangle({x:left,y:y-7,width:right-left,height:22,color:mist});
    text(m.date,left+5,y); text(m.details,left+103,y);
    rightText(m.work,right-90,y);rightText(m.pause,right-6,y);y-=25;
  }
  function ensure(h:number) {
    if (y-h>=55) return;
    pageStart();
    for(const part of wrap(view.employee.name,10,right-left)) {text(part,left,y,10);y-=15;}
    text(sheetDate(view.first,locale)+' – '+sheetDate(view.last,locale),left,y,9,muted);
    y-=25;tableHeader();
  }
  function wrap(s:string,size:number,max:number) {
    const lines:string[]=[];let part='';
    for(const c of s) {
      if(part && font.widthOfTextAtSize(part+c,size)>max) {lines.push(part);part='';}
      part+=c;
    }
    lines.push(part);return lines;
  }
  function note(s:string) {
    for(const part of wrap(s,9,right-left)) {ensure(13);text(part,left,y,9,muted);y-=14;}
  }
  pageStart();
  text(m.title,left,y,25,emerald);y-=25;
  note((view.kind==='week'?m.week:m.month)+'   /   '+sheetDate(view.first,locale)+' – '+sheetDate(view.last,locale)+'   ·   '+m.zone);
  note(m.employee+'   '+view.employee.name);
  note((issue?m.issuedAt:m.asOf)+'   '+sheetStamp(issuedAt,locale));
  if(issue) note(m.reviewer+'   '+issue.reviewer);
  if(view.lastCorrection) {
    const change=view.lastCorrection;
    note(m.corrected+' #'+change.id+' · '+sheetStamp(change.at,locale));
    note(m.requestedBy+' '+change.requester+' · '+m.checkedBy+' '+change.name);
  }
  if(view.openSince!==null) note(m.openFrom+'   '+sheetStamp(view.openSince,locale));
  // F74 §3.6: only in periods with F74 shifts; earlier editions are stored bytes and stay as they were.
  if(view.control) {
    const c=view.control;
    note(m.planned+' '+sheetDuration(c.plannedMs,false)+'   ·   '+m.approvedOt+' '+sheetDuration(c.approvedMs,false)+'   ·   '+m.rejectedOt+' '+sheetDuration(c.rejectedMs,false)+'   ·   '+m.pendingOt+' '+sheetDuration(c.pendingMs,false));
    for(const plan of c.plans) note(planText(plan,locale));
    for(const mark of c.marks) note(sheetDate(mark.date,locale,true)+'   '+markText(mark,locale));
    if(c.pendingCases.length) note(m.pendingOvertime+'   '+c.pendingCases.map(item=>sheetDate(item.date,locale)).join(' · '));
  }
  if(view.pending.length) note(m.pending+'   '+view.pending.map(p=>'#'+p.id+' '+m[p.type]+' '+sheetDate(p.date,locale)).join(' · '));
  y-=11;text(m.work,left,y,9,muted);text(m.pause,left+208,y,9,muted);y-=24;
  text(sheetDuration(view.workMs),left,y,22,emerald);text(sheetDuration(view.breakMs),left+208,y,22);y-=29;
  tableHeader();
  const today=berlinDate(view.observedAt);
  for(const day of view.days) {
    ensure(day.intervals.length?43:19);
    text(sheetDate(day.date,locale,true),left+5,y);
    const status=[day.open?m.open:'',day.pending.length?day.pending.map(n=>'#'+n).join(', '):''].filter(Boolean).join(' · ');
    const label=status || (!day.intervals.length?(day.date>today?m.future:m.empty):'');
    if(label) text(label,left+103,y,8,muted);
    rightText(sheetDuration(day.workMs),right-90,y);rightText(sheetDuration(day.breakMs),right-6,y); y-=14;
    for(const interval of day.intervals) {
      if(y-14<55) {ensure(15);text(sheetDate(day.date,locale,true),left+5,y,8,muted);}
      const nextDay=berlinDate(interval.from)!==berlinDate(interval.to)?' (+1)': '';
      const span=sheetTime(interval.from,locale)+' – '+sheetTime(interval.to,locale)+nextDay;
      text(span,left+103,y,8);text(interval.state==='working'?m.work:m.pause,right-119,y,8,muted);y-=13;
    }
    line(y+7);y-=6;
  }
  const pages=doc.getPages();
  pages.forEach((p,i)=>{
    page=p;line(41);
    text('ReSchuhe Studio OS   ·   '+m.zone,left,25,8,muted);
    rightText(m.page+' '+(i+1)+' / '+pages.length,right,25,8);
  });
  return Buffer.from(await doc.save());
}
