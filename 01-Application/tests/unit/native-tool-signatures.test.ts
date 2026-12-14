import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// T-006: `npm test` builds the macOS tools first (pretest). Each must carry a valid signature with a fixed identifier,
// and the camera and USB import must have their Info.plist bound, or macOS treats every build as a new program.
const native = path.join(process.cwd(), '.native');
const tools = [
  { name: 'ReSchuhe Studio Camera.app', id: 'studio.reschuhe.visit-camera', plist: true },
  { name: 'usb-photo', id: 'studio.reschuhe.atelier.usb-photo', plist: true },
  { name: 'heic-preview', id: 'studio.reschuhe.heic-preview', plist: false },
  { name: 'studio-mailbox', id: 'studio.reschuhe.studio-mailbox', plist: false },
];

describe.skipIf(process.platform !== 'darwin')('macOS tool signatures (T-006)', () => {
  it.each(tools)('$name verifies strictly with a fixed identifier', ({ name, id, plist }) => {
    const tool = path.join(native, name);
    const verify = spawnSync('/usr/bin/codesign', ['--verify', '--strict', tool], { encoding: 'utf8' });
    expect(verify.status, verify.stderr).toBe(0);
    const details = spawnSync('/usr/bin/codesign', ['-dv', tool], { encoding: 'utf8' }).stderr;
    expect(details).toMatch(new RegExp('^Identifier=' + id.replaceAll('.', '\\.') + '$', 'm'));
    if (plist) expect(details).toMatch(/^Info\.plist entries=\d+$/m);
  });
});
