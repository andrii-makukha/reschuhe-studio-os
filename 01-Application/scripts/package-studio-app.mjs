// npm run app:package — builds ReSchuhe Studio OS.app from a committed ref (default: main).
// Typecheck, lint, unit tests and the production build run on the exported release; any failure stops before install.
// The release is exported with git archive into <project>/.studio-release-<commit>/ (ignored by Git, no nested
// repository), so branch work, tests and verify builds never change what the installed app runs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workingApplication = fileURLToPath(new URL('../', import.meta.url));
const projectRoot = resolve(workingApplication, '..');
const APP_NAME = 'ReSchuhe Studio OS';
// Run on the exported copy of the ref before anything is installed; build last.
const RELEASE_CHECKS = ['typecheck', 'lint', 'test', 'build'];
const RELEASE_PREFIX = '.studio-release-';

function parse(argv) {
  const options = { ref: 'main', installDir: '/Applications', port: 4317, dataRoot: join(projectRoot, '02-Studio-Data'),
    releaseRoot: projectRoot, bundleId: 'studio.reschuhe.os', sourceDir: null, keep: 2 };
  for (let i = 0; i < argv.length; i += 1) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--ref') options.ref = value;
    else if (flag === '--install-dir') options.installDir = value;
    else if (flag === '--port') options.port = Number(value);
    else if (flag === '--data-root') options.dataRoot = value;
    else if (flag === '--release-root') options.releaseRoot = value;
    else if (flag === '--bundle-id') options.bundleId = value;
    else if (flag === '--source-dir') options.sourceDir = value; // tests only: wrap an existing build, no export
    else throw new Error(`Unknown option ${flag}`);
    i += 1;
  }
  for (const key of ['installDir', 'dataRoot', 'releaseRoot']) if (!isAbsolute(options[key])) throw new Error(`${key} must be absolute`);
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) throw new Error('Invalid port');
  if (!/^[a-z0-9.-]+$/.test(options.bundleId)) throw new Error('Invalid bundle id');
  return options;
}

const run = (file, args, cwd, extra = {}) => execFileSync(file, args, { cwd, stdio: 'inherit', ...extra });
const read = (file, args, cwd) => execFileSync(file, args, { cwd, encoding: 'utf8' }).trim();
const step = text => console.log(`\n▸ ${text}`);

async function portAnswers(port) {
  try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) }); return true; } catch { return false; }
}

function exportRelease(options, commit) {
  // The release must sit directly in the project root: the data-access guard accepts the studio data only as
  // <application>/../02-Studio-Data, exactly as for the working copy. The guard is not relaxed for releases.
  const application = join(options.releaseRoot, `${RELEASE_PREFIX}${commit.slice(0, 12)}`);
  const stampFile = join(application, '.next', 'rs-studio-app.json');
  // A release is reused only if this same commit already passed every release check.
  if (existsSync(stampFile) && JSON.parse(readFileSync(stampFile, 'utf8')).checks?.join() === RELEASE_CHECKS.join()) {
    step(`Release ${commit.slice(0, 12)} already checked and built — reused`); return application;
  }
  mkdirSync(options.releaseRoot, { recursive: true, mode: 0o700 });
  const staging = join(options.releaseRoot, `${RELEASE_PREFIX}staging-${commit.slice(0, 12)}-${process.pid}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { mode: 0o700 });
  try {
    step(`Export ${commit.slice(0, 12)} (git archive, no .git inside)`);
    const archive = execFileSync('git', ['-C', projectRoot, 'archive', '--format=tar', `${commit}:01-Application`], { maxBuffer: 1024 * 1024 * 1024 });
    execFileSync('/usr/bin/tar', ['-x', '-C', staging], { input: archive });
    const stagedApp = staging;
    // A unit test reads the recovery launcher next to the application; outside the project root supply it from the ref.
    const recovery = join(options.releaseRoot, 'ReSchuhe Recovery.terminal');
    if (options.releaseRoot !== projectRoot && !existsSync(recovery)) {
      writeFileSync(recovery, execFileSync('git', ['-C', projectRoot, 'show', `${commit}:ReSchuhe Recovery.terminal`]));
    }
    const nvmrc = readFileSync(join(stagedApp, '.nvmrc'), 'utf8').trim();
    if (process.version !== `v${nvmrc}`) throw new Error(`Release needs Node v${nvmrc}, running ${process.version}`);
    const sameLock = readFileSync(join(stagedApp, 'package-lock.json')).equals(readFileSync(join(workingApplication, 'package-lock.json')));
    if (sameLock && existsSync(join(workingApplication, 'node_modules'))) {
      step('Dependencies: lockfile identical — APFS clone of node_modules (no extra space, offline)');
      run('/bin/cp', ['-c', '-R', join(workingApplication, 'node_modules'), join(stagedApp, 'node_modules')]);
    } else {
      step('Dependencies: npm ci from the release lockfile');
      run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund'], stagedApp);
    }
    // Any failing check throws here: the staging copy is removed and nothing is installed.
    for (const script of RELEASE_CHECKS) {
      step(`Release check: npm run ${script}`);
      run('npm', ['run', script], stagedApp, { env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
    }
    const buildId = readFileSync(join(stagedApp, '.next', 'BUILD_ID'), 'utf8').trim();
    writeFileSync(join(stagedApp, '.next', 'rs-studio-app.json'), JSON.stringify({ commit, ref: options.ref, buildId, node: process.version, checks: RELEASE_CHECKS, packagedAt: new Date().toISOString() }, null, 2) + '\n');
    rmSync(application, { recursive: true, force: true });
    renameSync(staging, application);
    return application;
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

function stampExisting(application) {
  const buildId = readFileSync(join(application, '.next', 'BUILD_ID'), 'utf8').trim();
  const commit = read('git', ['-C', application, 'rev-parse', 'HEAD'], application);
  writeFileSync(join(application, '.next', 'rs-studio-app.json'), JSON.stringify({ commit, ref: 'working-tree', buildId, node: process.version, packagedAt: new Date().toISOString(), test: true }, null, 2) + '\n');
}

function plist(values) {
  const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const body = Object.entries(values).map(([key, value]) => typeof value === 'boolean'
    ? `<key>${key}</key>${value ? '<true/>' : '<false/>'}` : `<key>${key}</key><string>${escape(value)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${body}\n</dict></plist>\n`;
}

function buildBundle(options, application, workDir) {
  step('Native app, icon from the original RS mark, ad-hoc signature');
  const stamp = JSON.parse(readFileSync(join(application, '.next', 'rs-studio-app.json'), 'utf8'));
  const bundle = join(workDir, `${APP_NAME}.app`);
  rmSync(bundle, { recursive: true, force: true });
  mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true });
  mkdirSync(join(bundle, 'Contents', 'Resources'), { recursive: true });
  const cc = (source, output, frameworks) => run('/usr/bin/xcrun', ['clang', '-fobjc-arc', '-O2', '-Wall', '-Wextra', '-Werror', '-Wno-unused-parameter',
    '-mmacosx-version-min=14.0', ...frameworks.flatMap(f => ['-framework', f]), source, '-o', output]);
  cc(join(application, 'native', 'studio-app.m'), join(bundle, 'Contents', 'MacOS', 'studio-app'), ['AppKit', 'WebKit', 'Security', 'LocalAuthentication']);
  const iconTool = join(workDir, 'app-icon'), iconset = join(workDir, 'AppIcon.iconset');
  cc(join(application, 'native', 'app-icon.m'), iconTool, ['AppKit']);
  rmSync(iconset, { recursive: true, force: true });
  run(iconTool, [join(application, 'public', 'brand', 'reschuhe-rs.svg'), iconset]);
  run('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', join(bundle, 'Contents', 'Resources', 'AppIcon.icns')]);
  rmSync(iconset, { recursive: true, force: true }); rmSync(iconTool, { force: true });
  writeFileSync(join(bundle, 'Contents', 'Info.plist'), plist({
    CFBundleIdentifier: options.bundleId, CFBundleName: APP_NAME, CFBundleDisplayName: APP_NAME,
    CFBundleExecutable: 'studio-app', CFBundleIconFile: 'AppIcon', CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: stamp.commit.slice(0, 12), CFBundleVersion: stamp.packagedAt.replace(/\D/g, '').slice(0, 14),
    CFBundleDevelopmentRegion: 'de', CFBundleLocalizations: 'de', LSMinimumSystemVersion: '14.0',
    LSApplicationCategoryType: 'public.app-category.business', NSHighResolutionCapable: true, NSSupportsAutomaticTermination: false,
    NSHumanReadableCopyright: 'ReSchuhe · interne Studioverwaltung',
    RSNodePath: process.execPath, RSApplicationRoot: application, RSDataRoot: options.dataRoot, RSPort: String(options.port), RSReleaseCommit: stamp.commit,
  }).replace('<key>CFBundleLocalizations</key><string>de</string>', '<key>CFBundleLocalizations</key><array><string>de</string><string>ru</string></array>'));
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--identifier', options.bundleId, bundle]);
  run('/usr/bin/codesign', ['--verify', '--strict', bundle]);
  return bundle;
}

function install(bundle, installDir) {
  step(`Install into ${installDir}`);
  mkdirSync(installDir, { recursive: true });
  const final = join(installDir, `${APP_NAME}.app`), incoming = join(installDir, `.${APP_NAME}.incoming.app`), previous = join(installDir, `.${APP_NAME}.previous.app`);
  rmSync(incoming, { recursive: true, force: true }); rmSync(previous, { recursive: true, force: true });
  run('/usr/bin/ditto', [bundle, incoming]);
  if (existsSync(final)) renameSync(final, previous);
  renameSync(incoming, final);
  rmSync(previous, { recursive: true, force: true });
  // Register the new bundle so Launchpad, Spotlight and the Dock show the current icon.
  try { run('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', final]); } catch { /* cosmetic */ }
  return final;
}

function prune(options, keepApplication) {
  if (!existsSync(options.releaseRoot)) return;
  const releases = readdirSync(options.releaseRoot).filter(name => new RegExp(`^${RELEASE_PREFIX.replace('.', '\\.')}[0-9a-f]{12}$`).test(name))
    .map(name => ({ name, time: statSync(join(options.releaseRoot, name)).mtimeMs })).sort((a, b) => b.time - a.time);
  for (const { name } of releases.slice(options.keep)) {
    if (join(options.releaseRoot, name) === keepApplication) continue;
    step(`Remove old release ${name}`);
    rmSync(join(options.releaseRoot, name), { recursive: true, force: true });
  }
}

const options = parse(process.argv.slice(2));
if (await portAnswers(options.port)) {
  console.error(`Port ${options.port} is in use. Quit ${APP_NAME} first; nothing was stopped.`); process.exit(1);
}
if (!existsSync(options.dataRoot)) { console.error('The data root does not exist; nothing was created.'); process.exit(1); }
let application;
if (options.sourceDir) {
  application = resolve(options.sourceDir);
  stampExisting(application);
} else {
  const commit = read('git', ['-C', projectRoot, 'rev-parse', '--verify', `${options.ref}^{commit}`], projectRoot);
  application = exportRelease(options, commit);
}
const workDir = join(options.releaseRoot, `${RELEASE_PREFIX}bundle-${process.pid}`);
mkdirSync(workDir, { recursive: true, mode: 0o700 });
try {
  const bundle = buildBundle(options, application, workDir);
  const installed = install(bundle, options.installDir);
  if (!options.sourceDir) prune(options, application);
  console.log(`\nPASS ${APP_NAME}.app installed: ${installed}\n     release ${application}\n     data root ${options.dataRoot}, port ${options.port}`);
} finally { rmSync(workDir, { recursive: true, force: true }); }
