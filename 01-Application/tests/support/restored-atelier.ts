import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { expect, type Browser, type Page } from '@playwright/test';
import { signIn, sessionState } from './access-browser';
import { data, post } from './pricing-browser';

export function takeAtelierBackup() {
  return execFileSync(process.execPath, ['--conditions=react-server','--import','tsx','tests/support/restore-atelier-backup.ts'], { encoding:'utf8' }).trim();
}

// Each restored process gets a fresh runtime identity and its own loopback listener.
export async function openRestoredAtelier(browser:Browser, root:string) {
  const source=process.env.RS_DATA_ROOT;
  if(!source)throw Error('Isolated source required');
  const database=(dir:string)=>path.join(dir,'Database','reschuhe-studio.sqlite');
  execFileSync(process.execPath,['--import','tsx','scripts/check-photo-request-restore.ts',database(source),database(root)],{stdio:'pipe'});
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw Error('Test listener unavailable');
  await new Promise<void>((resolve, reject) => probe.close(err => err ? reject(err) : resolve()));
  const origin = 'http://127.0.0.1:' + address.port;
  const child = spawn(process.execPath, ['scripts/local-server.mjs','start','--port',String(address.port)], {
    env:{...process.env,RS_DATA_ROOT:root}, stdio:['ignore','pipe','ignore'],
  });
  const stopped = once(child, 'exit');
  let output = '';
  child.stdout.on('data', chunk => { output = (output + String(chunk)).slice(-4000); });
  const pages:Page[] = [];
  async function close() {
    try { await Promise.all(pages.map(page => page.close())); }
    finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await stopped;
    }
  }
  try {
    await expect.poll(() => {
      if (child.exitCode !== null || child.signalCode !== null) throw Error('Restored server exited');
      return output.includes('Ready in');
    }, {timeout:15000}).toBe(true);
    async function page() {
      const result = await browser.newPage({baseURL:origin});
      pages.push(result);
      return result;
    }
    return {origin, page, close,
      login:(p:Page, role:string) => signIn(p, role, {origin, navigate:false, resetLocale:false}),
      session:(p:Page) => sessionState(p.request,origin),
      read:<T>(p:Page,scope:string,op:string,input:Record<string,unknown>) => post(p,scope,op,input,origin).then(r=>data<T>(r)),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
