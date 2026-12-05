import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { realpathSync, readFileSync, lstatSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
assert.equal(basename(root), 'ReSchuhe-Studio-OS');
assert.equal(basename(dirname(root)), 'Desktop');
assert.equal(realpathSync(git('rev-parse', '--show-toplevel')), root);
assert.equal(lstatSync(resolve(root, '01-Application')).isSymbolicLink(), false);
const tracked = git('ls-files').split('\n').filter(Boolean);
assert.equal(tracked.some((name) => name.startsWith('02-Studio-Data/')), false);
for (const ignored of ['02-Studio-Data/Database/studio.sqlite','01-Application/.env.local','01-Application/node_modules/check','01-Application/.next/check','01-Application/test-results/check']) {
  assert.ok(git('check-ignore', '--no-index', ignored));
}
// Generated files (Next.js types, builds, native tools, releases, test output) are never tracked.
const generated = /(?:^|\/)(?:next-env\.d\.ts|[^/]+\.tsbuildinfo)$|(?:^|\/)(?:\.next|\.native|\.release|\.studio-release-[^/]+|\.test-work|node_modules|test-results|playwright-report|coverage)\//;
assert.deepEqual(tracked.filter((name) => generated.test(name)), [], 'Generated files must not be tracked');
for (const ignored of ['01-Application/next-env.d.ts','01-Application/tsconfig.tsbuildinfo','01-Application/.native/check','.release/check','.studio-release-0123456789ab/check']) {
  assert.ok(git('check-ignore', '--no-index', ignored), `${ignored} must be ignored`);
}
const candidates = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(Boolean);
const obviousSecret = /(?:sk-proj-[A-Za-z0-9_-]{24,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;
for (const name of candidates) {
  if (!/\.(?:ts|tsx|mjs|json|md|css|example)$/.test(name) || name.endsWith('package-lock.json')) continue;
  assert.equal(obviousSecret.test(readFileSync(resolve(root,name), 'utf8')), false, `Possible secret: ${name}`);
}
// Owner decision 04.12.2026: one private backup remote, nothing else.
assert.equal(git('remote'), 'origin', 'Only the private backup remote origin is allowed');
assert.equal(git('remote', 'get-url', '--all', 'origin'), 'https://github.com/andrii-makukha/reschuhe-studio-os.git', 'origin must be the private backup repository');
assert.equal(git('remote', 'get-url', '--push', '--all', 'origin'), 'https://github.com/andrii-makukha/reschuhe-studio-os.git', 'origin push URL must be the private backup repository');
console.log(`PASS workspace path, Git boundary, ignore rules, only the private backup remote; obvious-secret patterns checked in ${candidates.length} candidate files (not a complete security audit).`);
