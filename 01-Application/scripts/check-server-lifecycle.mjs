import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const applicationRoot = fileURLToPath(new URL('../', import.meta.url));
const dataRoot = resolve(applicationRoot, '../02-Studio-Data');
const port = 4319;
const sqlitePath = resolve(dataRoot, 'Database/reschuhe-studio.sqlite');
function fingerprint(directory) {
  return readdirSync(directory, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const name = resolve(directory, entry.name);
    // SQLite may update WAL reader coordination even on a query_only connection.
    // SHM and an empty WAL contain no committed data; protect all persistent files and nonempty WAL.
    if (entry.isDirectory()) return fingerprint(name);
    assert.equal(entry.isSymbolicLink(), false);
    if (name === `${sqlitePath}-shm` || (name === `${sqlitePath}-wal` && statSync(name).size === 0)) return [];
    return [{ name, hash: createHash('sha256').update(readFileSync(name)).digest('hex'), mtime: statSync(name).mtimeMs }];
  });
}
const before = fingerprint(dataRoot);
for (const mode of ['dev', 'start']) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const server = spawn(process.execPath, ['scripts/local-server.mjs', mode, '--port', String(port)], {
      cwd: applicationRoot, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    });
    let output = '';
    server.stdout.on('data', chunk => { output = (output + chunk.toString()).slice(-12000); });
    server.stderr.on('data', chunk => { output = (output + chunk.toString()).slice(-12000); });
    const stopped = new Promise((done, reject) => { server.once('exit', code => done(code)); server.once('error', reject); });
    try {
      let ready = false;
      for (let poll = 0; poll < 120; poll += 1) {
        if (server.exitCode !== null) throw new Error(output);
        try {
          const response = await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(1500) });
          if (response.ok && (await response.text()).includes('Interne Studioverwaltung')) { ready = true; break; }
        } catch { /* bounded readiness polling */ }
        await delay(250);
      }
      assert.ok(ready, `${mode} did not become ready: ${output}`);
      const sockets = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
      assert.ok(sockets.includes(`127.0.0.1:${port}`));
      assert.ok(!sockets.includes(`*:${port}`));
      assert.ok(!sockets.includes(`[::]:${port}`));
      console.log(`PASS ${mode} launch ${attempt}: HTTP200, rendered DE, IPv4 loopback only`);
    } finally {
      server.kill('SIGTERM');
      await Promise.race([stopped, delay(10000).then(() => { throw new Error(`Owned ${mode} process did not stop`); })]);
    }
    let listening = '';
    try { listening = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }); } catch (error) {
      if (error.status !== 1) throw error;
    }
    assert.equal(listening, '', `${mode} left a listening process`);
    console.log(`PASS ${mode} stop ${attempt}: process exited and test port released`);
  }
}
assert.deepEqual(fingerprint(dataRoot), before, 'Rendering or server lifecycle changed studio data');
console.log('PASS runtime checks preserved persistent studio-data bytes/mtimes and nonempty WAL; transient SHM/empty WAL excluded');
