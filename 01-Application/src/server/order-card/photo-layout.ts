import 'server-only';
import {digest,PhotoFileError} from '../passport/photo-files';

export interface PhotoSlot {id:string;offset:number}
// pdf-lib embeds each normalized JPEG verbatim, in insertion order. Keep only the intervening PDF
// bytes so an issued card neither duplicates photo storage nor requires a future template re-render.
export function storeLayout(pdf:Buffer,images:{id:string;bytes:Buffer}[]) {
  const pieces:Buffer[]=[];const slots:PhotoSlot[]=[];
  let cursor=0,offset=0;
  for(const image of images){
    const start=pdf.indexOf(image.bytes,cursor);
    if(start<0)throw new PhotoFileError();
    pieces.push(pdf.subarray(cursor,start));offset+=start-cursor;
    slots.push({id:image.id,offset});cursor=start+image.bytes.length;
  }
  pieces.push(pdf.subarray(cursor));
  return {layout:Buffer.concat(pieces),slots,hash:digest(pdf)};
}
export function restoreLayout(layout:Buffer,slots:PhotoSlot[],read:(id:string)=>Buffer,hash:string) {
  let offset=0;const parts:Buffer[]=[];
  for(const slot of slots){
    if(slot.offset<offset||slot.offset>layout.length)throw new PhotoFileError();
    parts.push(layout.subarray(offset,slot.offset),read(slot.id));offset=slot.offset;
  }
  parts.push(layout.subarray(offset));
  const pdf=Buffer.concat(parts);
  if(digest(pdf)!==hash)throw new PhotoFileError();
  return pdf;
}
