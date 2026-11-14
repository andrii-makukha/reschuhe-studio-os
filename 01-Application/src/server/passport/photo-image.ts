import 'server-only';
import sharp from 'sharp';
import { PHOTO_MAX_BYTES } from '@/passport/photo-contract';
import { hasHeicBrand, heicPixels } from './heic';

export class InvalidPhoto extends Error { readonly code = 'INVALID_PHOTO'; }
export type PhotoFormat = 'jpeg' | 'png' | 'webp' | 'heic';
const png = Buffer.from([137,80,78,71,13,10,26,10]);
function formatOf(bytes: Buffer): PhotoFormat | null {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.subarray(0,8).equals(png)) return 'png';
  if (bytes.toString('latin1',0,4) === 'RIFF' && bytes.toString('latin1',8,12) === 'WEBP') return 'webp';
  return hasHeicBrand(bytes) ? 'heic' : null;
}
export async function preparePhoto(original:Buffer) {
  if (!original.length || original.length > PHOTO_MAX_BYTES) throw new InvalidPhoto();
  const format = formatOf(original);
  if (!format) throw new InvalidPhoto();
  try {
    const camera = format === 'heic' ? await heicPixels(original) : null;
    const image = camera ? sharp(camera.data,{raw:{width:camera.width,height:camera.height,channels:4}}) :
      sharp(original,{limitInputPixels:50000000,failOn:'warning'});
    if (!camera) {
      const meta = await image.metadata();
      if (meta.format !== format || (meta.pages ?? 1) !== 1 || !meta.width || !meta.height) throw new InvalidPhoto();
    }
    const {data:display,info} = await image.autoOrient().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true})
      .flatten({background:'#ffffff'}).toColourspace('srgb').jpeg({quality:88}).toBuffer({resolveWithObject:true});
    const thumb = await sharp(display).resize({width:480,height:480,fit:'inside',withoutEnlargement:true}).jpeg({quality:80}).toBuffer();
    return {format,width:info.width,height:info.height,files:{original,display,thumb}};
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'PHOTO_DECODER_UNAVAILABLE') throw error;
    throw new InvalidPhoto();
  }
}
