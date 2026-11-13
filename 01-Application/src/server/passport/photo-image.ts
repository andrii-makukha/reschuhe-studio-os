import 'server-only';
import sharp from 'sharp';
import { PHOTO_MAX_BYTES } from '@/passport/photo-contract';
export class InvalidPhoto extends Error { readonly code='INVALID_PHOTO'; }
const png=Buffer.from([137,80,78,71,13,10,26,10]);
export async function preparePhoto(original:Buffer) {
  if(!original.length||original.length>PHOTO_MAX_BYTES)throw new InvalidPhoto();
  const format=original.subarray(0,3).equals(Buffer.from([255,216,255]))?'jpeg':
    original.subarray(0,8).equals(png)?'png':original.toString('ascii',0,4)==='RIFF'&&original.toString('ascii',8,12)==='WEBP'?'webp':null;
  if(!format)throw new InvalidPhoto();
  try {
    const image=sharp(original,{limitInputPixels:50000000,failOn:'warning'});
    const meta=await image.metadata();
    if(meta.format!==format||(meta.pages??1)!==1||!meta.width||!meta.height)throw new InvalidPhoto();
    const {data:display,info}=await image.autoOrient().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true})
      .flatten({background:'#ffffff'}).toColourspace('srgb').jpeg({quality:88}).toBuffer({resolveWithObject:true});
    const thumb=await sharp(display).resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).jpeg({quality:80}).toBuffer();
    return {format,width:info.width,height:info.height,files:{original,display,thumb}};
  } catch {throw new InvalidPhoto();}
}
