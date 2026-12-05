// Started by ReSchuhe Studio OS.app (never by a browser or a build step).
// Protocol on stdout, one line each: RS_READY <url> | RS_ATTACHED <url> | RS_ERROR <code> | RS_STOPPED <code>.
// The app keeps stdin open; EOF means the app is gone and the owned server is stopped.
import { spawn, execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, renameSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const applicationRoot = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.RS_STUDIO_PORT ?? 4317);
const origin = `http://127.0.0.1:${port}`;
const READY_MARKER = 'Interne Studioverwaltung';
const START_TIMEOUT_MS = Number(process.env.RS_STUDIO_START_TIMEOUT_MS ?? 90000);
const STOP_TIMEOUT_MS = 20000;
const dataRoot = process.env.RS_DATA_ROOT && isAbsolute(process.env.RS_DATA_ROOT)
  ? process.env.RS_DATA_ROOT : resolve(applicationRoot, '..', '02-Studio-Data');
const logFile = resolve(dataRoot, 'Logs', 'studio-app.log');

// Technical lines only: no request bodies, names or customer data reach this log.
function log(line) {
  const logs = resolve(dataRoot, 'Logs');
  if (!existsSync(logs)) return; // Never create data folders as a side effect.
  try {
    if (existsSync(logFile) && statSync(logFile).size > 1024 * 1024) renameSync(logFile, `${logFile}.1`);
    appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
  } catch { /* logging must never stop the studio */ }
}
function emit(kind, value) { process.stdout.write(`${kind} ${value}\n`); log(`${kind} ${value}`); }
function fail(code, detail = '') { if (detail) log(`detail ${code}: ${detail.slice(-4000)}`); emit('RS_ERROR', code); process.exit(1); }

process.on('uncaughtException', error => fail('LAUNCHER_FAILED', String(error?.stack ?? error)));

function preflight() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail('INVALID_PORT');
  const expected = readFileSync(resolve(applicationRoot, '.nvmrc'), 'utf8').trim();
  if (process.version !== `v${expected}`) fail('NODE_VERSION', `${process.version} != v${expected}`);
  const buildId = resolve(applicationRoot, '.next', 'BUILD_ID');
  if (!existsSync(buildId)) fail('BUILD_MISSING');
  const stampFile = resolve(applicationRoot, '.next', 'rs-studio-app.json');
  if (!existsSync(stampFile)) fail('BUILD_UNPACKAGED');
  const stamp = JSON.parse(readFileSync(stampFile, 'utf8'));
  if (stamp.buildId !== readFileSync(buildId, 'utf8').trim()) fail('BUILD_UNPACKAGED', 'BUILD_ID changed after packaging');
  for (const tool of ['studio-mailbox', 'heic-preview', 'usb-photo']) {
    if (!existsSync(resolve(applicationRoot, '.native', tool))) fail('NATIVE_TOOLS_MISSING', tool);
  }
  if (!existsSync(dataRoot)) fail('DATA_ROOT_MISSING');
  return stamp;
}

async function probe() {
  try {
    const response = await fetch(origin + '/', { signal: AbortSignal.timeout(1500), redirect: 'manual' });
    const text = await response.text();
    return response.ok && text.includes(READY_MARKER) ? 'studio' : 'foreign';
  } catch (error) {
    const code = error?.cause?.code;
    return code === 'ECONNREFUSED' ? 'free' : 'foreign';
  }
}

function listeners() {
  try {
    return execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) { if (error.status === 1) return ''; throw error; }
}

const stamp = preflight();
log(`launch commit=${stamp.commit} build=${stamp.buildId} port=${port}`);

const state = await probe();
if (state === 'studio') { emit('RS_ATTACHED', origin); process.exit(0); }
if (state === 'foreign' || listeners() !== '') fail('PORT_BUSY');

let output = '';
const server = spawn(process.execPath, [resolve(applicationRoot, 'scripts', 'local-server.mjs'), 'start', '--port', String(port)], {
  cwd: applicationRoot, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', RS_DATA_ROOT: dataRoot },
});
const keep = chunk => { output = (output + chunk.toString()).slice(-16000); };
server.stdout.on('data', keep); server.stderr.on('data', keep);
const exited = new Promise(done => server.once('exit', (code, signal) => done({ code, signal })));
let stopping = false;

async function stop(reason, exitCode = 0) {
  if (stopping) return; stopping = true;
  log(`stop requested: ${reason}`);
  if (server.exitCode === null && server.signalCode === null) {
    server.kill('SIGTERM');
    const result = await Promise.race([exited, delay(STOP_TIMEOUT_MS).then(() => null)]);
    if (!result) { log('server did not stop in time; forcing exit'); server.kill('SIGKILL'); await exited; }
  }
  log('server stopped');
  process.exit(exitCode);
}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { void stop(signal); });
process.stdin.on('end', () => { void stop('app closed'); });
process.stdin.on('error', () => { void stop('app pipe closed'); });
// The app reports page loads for diagnostics: a fixed kind and one lowercase path segment only.
let pending = '';
process.stdin.on('data', chunk => {
  pending = (pending + chunk.toString()).slice(-4096);
  let index;
  while ((index = pending.indexOf('\n')) >= 0) {
    const line = pending.slice(0, index); pending = pending.slice(index + 1);
    if (/^RS_PAGE(?:_FAILED|_CRASHED)? \/[a-z-]{0,40}$|^RS_PAGE(?:_FAILED|_CRASHED)? \/\?$/.test(line)) log(line);
  }
});
process.stdin.resume();

const started = Date.now();
let ready = false;
while (Date.now() - started < START_TIMEOUT_MS) {
  if (server.exitCode !== null || server.signalCode !== null) fail('SERVER_EXIT', output);
  if (await probe() === 'studio') { ready = true; break; }
  await delay(250);
}
if (!ready) { server.kill('SIGTERM'); await Promise.race([exited, delay(STOP_TIMEOUT_MS)]); fail('START_TIMEOUT', output); }
// The page alone is not enough: the studio must actually reach its data (read-only session check, no write).
async function storageState() {
  try {
    const response = await fetch(origin + '/api/staff-access/session', { signal: AbortSignal.timeout(5000), headers: { Origin: origin } });
    const body = await response.json();
    if (body?.ok === true) return 'ok';
    return ['STORAGE_UNAVAILABLE', 'SCHEMA_INCOMPATIBLE'].includes(body?.error) ? body.error : 'STORAGE_UNAVAILABLE';
  } catch { return 'STORAGE_UNAVAILABLE'; }
}
const storage = await storageState();
if (storage !== 'ok') { emit('RS_ERROR', storage); await stop(`storage check: ${storage}`, 1); }
const sockets = listeners();
if (!sockets.includes(`127.0.0.1:${port}`) || sockets.includes(`*:${port}`) || sockets.includes(`[::]:${port}`)) {
  emit('RS_ERROR', 'NOT_LOOPBACK'); await stop('not loopback-only', 1);
}
emit('RS_READY', origin);

const result = await exited;
if (!stopping) { log(`server exited unexpectedly: ${JSON.stringify(result)} ${output.slice(-4000)}`); emit('RS_STOPPED', 'SERVER_EXIT'); process.exit(1); }
