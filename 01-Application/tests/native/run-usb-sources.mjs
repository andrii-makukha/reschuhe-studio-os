// Run the real browser/import flow against two synthetic Image Capture devices.
// Only the temporary application copy contains the simulated native executable.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../../', import.meta.url));
const capture = process.argv[2] === 'capture';
const sandbox = mkdtempSync(path.join(tmpdir(), capture ? 'reschuhe-direct-capture-' : 'reschuhe-usb-sources-'));
const copy = path.join(sandbox, '01-Application');
const output = path.join(app, 'test-results', path.basename(sandbox));
const run = (program, args, env = process.env) => execFileSync(program, args, {cwd:copy, env, stdio:'inherit'});
try {
  mkdirSync(copy);
  const tracked = execFileSync('git', ['ls-files', '-z', '--', '.'], {cwd:app, encoding:'utf8'}).split('\0').filter(Boolean);
  for (const file of tracked) {
    const destination = path.join(copy, file);
    mkdirSync(path.dirname(destination), {recursive:true});
    cpSync(path.join(app, file), destination);
  }
  run('/bin/cp', ['-cR', path.join(app, 'node_modules'), path.join(copy, 'node_modules')]);
  run('npm', ['run', 'build']);
  const target = capture ? ['-framework','CoreImage','-framework','CoreGraphics','-framework','ImageIO','-framework','UniformTypeIdentifiers',
    'tests/native/visit-camera-simulation.m','-o','.native/ReSchuhe Studio Camera.app/Contents/MacOS/visit-camera'] :
    ['-framework','ImageCaptureCore','tests/native/usb-picker-simulation.m','-o','.native/usb-photo'];
  run('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-O2', '-Wall', '-Wextra', '-Werror', '-Wno-unused-parameter',
    '-framework', 'AppKit', ...target]);
  run('npm', ['run', 'test:e2e', '--', 'tests/browser/asset-passport.spec.ts', '-g', capture ? 'a single AS keeps jpeg' : 'a single AS keeps heic'],
    {...process.env, ...(capture ? {RS_BROWSER_RUN:'f47-capture',RS_S03_CAPTURE_SIMULATION:'1'} : {RS_BROWSER_RUN:'s03-usb-sources',RS_S03_USB_SIMULATION:'1'})});
} finally {
  try {
    const results = path.join(copy, 'test-results');
    if (existsSync(results)) {
      mkdirSync(path.dirname(output), {recursive:true});
      cpSync(results, output, {recursive:true});
      console.info('Camera acceptance evidence:', output);
    }
  } finally { rmSync(sandbox, {recursive:true, force:true}); }
}
