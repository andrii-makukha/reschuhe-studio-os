import 'server-only';
import { readFileSync } from 'node:fs';
import path from 'node:path';

let assets: { font: Buffer; logo: string } | undefined;
export function studioPdfAssets() {
  if (assets) return assets;
  const base=path.join(process.cwd(),'public');
  const logo=readFileSync(path.join(base,'brand','reschuhe-rs.svg'),'utf8').match(/<path\b[^>]*\bd="([^"]+)"/)?.[1];
  if (!logo) throw new Error('Missing Atelier monogram');
  return assets={font:readFileSync(path.join(base,'fonts','Onest-Variable.ttf')),logo};
}
