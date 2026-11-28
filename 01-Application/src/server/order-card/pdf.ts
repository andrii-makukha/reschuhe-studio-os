import 'server-only';
import fontkit from '@pdf-lib/fontkit';
import {PDFDocument,PageSizes,rgb,type PDFPage} from 'pdf-lib';
import {getMessages} from '@/localization/messages';
import {formatDate} from '@/localization/formatting';
import {photoAngleKey,photoStageKey,type IssuedCard} from '@/order-card/contract';
import {cardText} from '@/order-card/text';
import {documentMoney} from '@/reception-documents/contract';
import {studioPdfAssets} from '../documents/pdf-assets';

export async function renderOrderCard(card:IssuedCard,images:Buffer[]) {
  const {locale}=card, m=cardText[locale],labels=getMessages(locale), assets=studioPdfAssets();
  const doc=await PDFDocument.create({updateMetadata:false});
  doc.setTitle(m.title+' · '+card.number);doc.setAuthor('ReSchuhe Studio');doc.setLanguage(locale);
  doc.setCreationDate(new Date(card.issuedAt));doc.setModificationDate(new Date(card.issuedAt));
  doc.registerFontkit(fontkit);
  const font=await doc.embedFont(assets.font,{subset:true});
  const ink=rgb(.075,.15,.13),green=rgb(.025,.30,.23),muted=rgb(.27,.36,.32),rule=rgb(.80,.85,.82),pale=rgb(.94,.96,.94);
  const [width,height]=PageSizes.A4, left=44, right=width-left;
  let page:PDFPage, y=0;
  function text(value:string,x:number,at:number,size:number,color=ink) {page.drawText(value,{x,y:at,size,font,color});}
  function rightText(value:string,at:number,size=10) {text(value,right-font.widthOfTextAtSize(value,size),at,size,muted);}
  function ruleAt(at:number){page.drawLine({start:{x:left,y:at},end:{x:right,y:at},thickness:.7,color:rule});}
  function startPage(){
    page=doc.addPage(PageSizes.A4);
    page.drawSvgPath(assets.logo,{x:left-4,y:height-24,scale:.009,color:green});
    text('ReSchuhe Studio',left+35,height-46,14,green);rightText(card.number,height-44,10);
    ruleAt(height-64);y=height-95;
  }
  function room(amount:number){if(y-amount<53)startPage();}
  function paragraph(value:string,size=10,color=ink,maxWidth=right-left){
    const lines:string[]=[];let line='';
    for(const word of value.split(/\s+/u)){
      if(line && font.widthOfTextAtSize(line+' '+word,size)>maxWidth){lines.push(line);line='';}
      if(line)line+=' ';
      for(const char of word){
        if(line && font.widthOfTextAtSize(line+char,size)>maxWidth){lines.push(line);line='';}
        line+=char;
      }
    }
    lines.push(line);
    for(const part of lines){room(size+5);text(part,left,y,size,color);y-=size+5;}
  }
  const money=(cents:number)=>documentMoney(cents,locale);
  startPage();
  paragraph(m.copy,10,muted);y-=15;paragraph(m.title,26,green);y-=5;
  paragraph(m.order+' · '+card.orderNumber+'     /     '+m.accepted+' · '+formatDate(card.acceptedAt,locale),10);
  paragraph(m.customer+' · '+card.customerName+'   ·   '+card.customerNumber,12);
  if(card.contact)paragraph(m.contact+' · '+card.contact);
  y-=10;
  for(const item of card.items){
    room(100);ruleAt(y+5);y-=17;
    paragraph([m.position+' '+item.position,item.assetNumber,item.quantity].filter(Boolean).join('   ·   '),10,muted);y-=4;
    paragraph(item.description,15,green);
    if(item.due)paragraph(m.due+' · '+item.due);
    y-=7;paragraph(m.condition,11,green);
    if(item.condition || !item.defects.length)paragraph(item.condition??m.unknown);
    for(const defect of item.defects)paragraph(defect);
    room(47);y-=8;paragraph(m.services,11,green);
    for(const service of item.services){
      room(17);rightText(money(service.grossCents),y);paragraph(service.quantity+' × '+service.name,10,ink,right-left-110);
      if(service.inclusion)paragraph(service.inclusion,9,muted);
      y-=3;
    }
    y-=11;
  }
  room(64);page!.drawRectangle({x:left-6,y:y-10,width:right-left+12,height:29,color:pale});
  text(m.gross,left,y,12,green);rightText(money(card.grossCents),y,14);
  for(let index=0;index<card.photos.length;index++){
    const photo=card.photos[index]!,item=card.items.find(entry=>entry.id===photo.itemId)!;
    if(index%2===0){startPage();paragraph(m.photos,21,green);y-=10;}
    const image=await doc.embedJpg(Uint8Array.from(images[index]!));
    paragraph([m.position+' '+item.position,item.assetNumber,labels[photoStageKey[photo.stage]],labels[photoAngleKey[photo.angle]]].filter(Boolean).join('   ·   '),11,green);
    const frame=255,box=image.scaleToFit(right-left-12,frame-12);
    page!.drawRectangle({x:left,y:y-frame,width:right-left,height:frame,color:pale});
    page!.drawImage(image,{x:left+(right-left-box.width)/2,y:y-frame+(frame-box.height)/2,width:box.width,height:box.height});
    y-=frame+30;
  }
  const pages=doc.getPages();
  pages.forEach((p,index)=>{page=p;ruleAt(41);text(m.copy+'   ·   '+card.orderNumber,left,25,8,muted);rightText((index+1)+' / '+pages.length,25,8);});
  return Buffer.from(await doc.save());
}
