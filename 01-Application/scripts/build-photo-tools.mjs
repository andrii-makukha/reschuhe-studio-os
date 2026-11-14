// Build for this Mac at setup/build time. No compiler or private temporary files on the upload path.
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, statSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(app,'.native');
mkdirSync(output,{recursive:true,mode:0o700});
const compiler = '/usr/bin/xcrun';
const targets = {
  'heic-preview':['Foundation','CoreGraphics','ImageIO','UniformTypeIdentifiers'],
  'usb-photo':['AppKit','ImageCaptureCore','Quartz'],
};
for (const [name, frameworks] of Object.entries(targets)) {
  const source = resolve(app,'native',name+'.m'), binary = resolve(output,name);
  const plist = resolve(app,'native','usb-info.plist');
  const inputs = [source,fileURLToPath(import.meta.url),...(name === 'usb-photo' ? [plist] : [])];
  const current = statSync(binary,{throwIfNoEntry:false});
  if (current && inputs.every(file=>statSync(file).mtimeMs <= current.mtimeMs)) continue;
  const pending = binary+'.'+process.pid;
  try {
    const metadata = name === 'usb-photo' ? ['-Wl,-sectcreate,__TEXT,__info_plist,'+plist] : [];
    execFileSync(compiler,['clang','-fobjc-arc','-O2','-Wall','-Wextra','-Werror','-Wno-unused-parameter',
      ...frameworks.flatMap(f=>['-framework',f]),...metadata,source,'-o',pending],{stdio:'inherit'});
    renameSync(pending,binary);
  } finally { rmSync(pending,{force:true}); }
}
