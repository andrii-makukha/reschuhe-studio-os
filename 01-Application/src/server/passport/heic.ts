import 'server-only';
import { execFile } from 'node:child_process';
import path from 'node:path';

const stillBrands = new Set(['heic','heix','heim','heis']);
const otherMedia = new Set(['avif','avis','hevc','hevx','hevm','hevs','msf1','qt  ']);

export function hasHeicBrand(bytes: Buffer): boolean {
  if (bytes.length < 16 || bytes.toString('latin1',4,8) !== 'ftyp') return false;
  const size = bytes.readUInt32BE(0), start = size === 1 ? 16 : 8;
  const end = size === 1 ? Number(bytes.readBigUInt64BE(8)) : size;
  if (end < start+8 || end > bytes.length || end % 4 !== 0) return false;
  let isStill = false;
  for (let i = start; i < end; i += 4) {
    if (i === start+4) continue; // minor version
    const brand = bytes.toString('latin1',i,i+4);
    if (otherMedia.has(brand)) return false;
    if (stillBrands.has(brand)) isStill = true;
  }
  if (!isStill) return false;
  // Image I/O can return a partial image even when an Apple HEIC is cut off mid-mdat.
  let offset = end, metadata = false;
  while (offset < bytes.length) {
    const remaining = bytes.length - offset;
    if (remaining < 8) return false;
    const type = bytes.toString('latin1',offset+4,offset+8);
    let size = bytes.readUInt32BE(offset);
    const header = size === 1 ? 16 : 8;
    if (remaining < header) return false;
    if (size === 1) {
      const extended = bytes.readBigUInt64BE(offset+8);
      if (extended > BigInt(remaining)) return false;
      size = Number(extended);
    } else if (size === 0) size = remaining;
    if (size < header || size > remaining) return false;
    if (type === 'meta') metadata = true;
    offset += size;
  }
  return metadata; // HEIF can also keep image data in an idat box inside meta.
}

export class DecoderUnavailable extends Error { readonly code = 'PHOTO_DECODER_UNAVAILABLE'; }
export async function heicPixels(bytes: Buffer): Promise<{data:Buffer;width:number;height:number}> {
  return new Promise((resolve,reject) => {
    const program = path.join(process.cwd(),'.native','heic-preview');
    const child = execFile(program,[],{encoding:'buffer',timeout:20000,killSignal:'SIGKILL',maxBuffer:8+2400*2400*4},(error,stdout) => {
      if (!error && stdout.length >= 8) {
        const width = stdout.readUInt32BE(0), height = stdout.readUInt32BE(4);
        if (width && height && width <= 2400 && height <= 2400 && stdout.length === 8+width*height*4) {
          resolve({data:stdout.subarray(8),width,height});
          return;
        }
      }
      if (error?.code === 'ENOENT' || error?.code === 'EACCES') reject(new DecoderUnavailable());
      else reject(new Error('Unreadable HEIC'));
    });
    // The decoder can close its input early. Its exit status owns the result.
    child.stdin!.on('error',() => {});
    child.stdin!.end(bytes);
  });
}
