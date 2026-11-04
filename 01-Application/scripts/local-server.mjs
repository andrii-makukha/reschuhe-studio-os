import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const applicationRoot = fileURLToPath(new URL('../', import.meta.url));
const [mode, ...args] = process.argv.slice(2);
if (!['dev', 'start'].includes(mode) || (args.length && (args.length !== 2 || args[0] !== '--port'))) {
  console.error('Usage: npm run dev|start -- [--port 4317]'); process.exit(1);
}
const port = Number(args[1] ?? 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('Port must be an integer from 1024 to 65535.'); process.exit(1);
}
// Fail explicitly instead of letting Next select a new port or stopping another process.
await new Promise((resolveReady, reject) => {
  const probe = createServer(); probe.once('error', reject);
  probe.listen(port, '127.0.0.1', () => probe.close(resolveReady));
}).catch((error) => { console.error(`Local port unavailable (${error.code ?? 'ERROR'}). Choose --port; no other process was stopped.`); process.exit(1); });
const child = spawn(process.execPath, [resolve(applicationRoot, 'node_modules/next/dist/bin/next'), mode, '--hostname', '127.0.0.1', '--port', String(port)], {
  cwd: applicationRoot, stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', RS_RUNTIME_INSTANCE: randomUUID(), RS_LOCAL_ORIGIN: `http://127.0.0.1:${port}` },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.once('error', (error) => { console.error(error.message); process.exit(1); });
child.once('exit', (code, signal) => { process.exit(code ?? (signal === 'SIGINT' ? 0 : 1)); });
