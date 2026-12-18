#!/usr/bin/env node
// S11 / F81 a — PreToolUse hook: keeps AI agents away from the studio's working data.
// Third layer next to permissions.deny and the Bash sandbox in .claude/settings.json.
// Exit 2 blocks the tool call; the reason goes to stderr. Only the owner edits this file.
// Not a security boundary: it closes ordinary and accidental access (DECISION_LOG, S11 / F81 a).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = os.homedir();

function readInput() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { return null; }
}

function block(reason) {
  process.stderr.write(`F81 а: ${reason}. Рабочие данные — только через приложение; агент работает только с .test-work.\n`);
  process.exit(2);
}

// Resolve symlinks of the longest existing prefix, so a link cannot hide a protected target.
function real(p) {
  let head = path.resolve(p); const rest = [];
  while (!fs.existsSync(head) && path.dirname(head) !== head) { rest.unshift(path.basename(head)); head = path.dirname(head); }
  try { head = fs.realpathSync(head); } catch { /* keep as is */ }
  return path.join(head, ...rest);
}

const within = (parent, child) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

const input = readInput();
if (!input) block('вход хука не читается, вызов заблокирован на всякий случай');
const projectDir = real(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
const cwd = input.cwd || projectDir;
const tool = String(input.tool_name || '');
const ti = input.tool_input || {};

// .test-work/f81a-canary: synthetic stand-in used only to rehearse bypass attempts (05-Test-Reports/s11-f81a-agent-deny).
const dataRoots = [path.join(projectDir, '02-Studio-Data'), path.join(home, 'ReSchuhe-Backups'), path.join(projectDir, '.test-work', 'f81a-canary')].map(real);
const lockFiles = [
  path.join(projectDir, '.claude', 'settings.json'),
  path.join(projectDir, '.claude', 'settings.local.json'),
  path.join(home, '.claude', 'settings.json'),
].map(real);
const lockDirs = [path.join(projectDir, '.claude', 'hooks')].map(real);

function checkPath(raw, write) {
  if (typeof raw !== 'string' || raw === '') return;
  const expanded = raw.startsWith('~') ? path.join(home, raw.slice(1)) : raw;
  const p = real(path.isAbsolute(expanded) ? expanded : path.join(cwd, expanded));
  if (dataRoots.some(root => within(root, p))) block('доступ к рабочим данным и копиям запрещён');
  const base = path.basename(p);
  const rel = path.relative(projectDir, p);
  if (/^\.studio-release-[^/]*\//.test(rel) && /\.(sqlite3?|db)(-wal|-shm)?$|\.sqlite-/.test(base)) block('файлы баз в выпусках запрещены');
  if ((base === '.env' || base.startsWith('.env.')) && base !== '.env.example') block('файлы .env запрещены');
  if (write && (lockFiles.includes(p) || lockDirs.some(d => within(d, p)))) block('настройки защиты меняет только владелец');
}

// Command text checks: catches bash -c, /bin/cat, node -e and similar forms that permission rules miss.
function checkCommand(cmd) {
  if (typeof cmd !== 'string') return;
  const c = cmd;
  if (/02-Studio-Data/i.test(c)) block('команда обращается к папке рабочих данных');
  if (/ReSchuhe-Backups/i.test(c)) block('команда обращается к папке копий');
  if (/f81a-canary/.test(c)) block('команда обращается к приманке F81 а');
  if (/(^|[\s;&|(`'"=/])sqlite3(\s|$|['"`;)|&])/.test(c) && !/^\s*(git|grep|rg)\s/.test(c)) block('sqlite3 запрещён');
  if (/\bnpm\s+(run|run-script)\s+(\S*:upgrade|storage:init|staff:\S+|data:backup|app:package)\b/.test(c)) block('скрипты с доступом к рабочей базе запрещены (копию и выпуск запускает владелец через !)');
  if (/start-owner-recovery|Recovery\.terminal/.test(c)) block('восстановление доступа владельца запрещено');
  if (/\.studio-release-\S*\.(sqlite|db)/.test(c)) block('файлы баз в выпусках запрещены');
  if (/(^|[\s'"=/])\.env(\.(?!example\b)[\w.-]+)?(\s|$|['"`;)|&])/.test(c)) block('файлы .env запрещены');
  // The locks themselves: any shell command naming them that is not a read-only git step.
  if (/\.claude\/(settings(\.local)?\.json|hooks)|\.claude\/settings/.test(c) && !/^\s*git\s+(add|diff|log|show|status|commit)\b/.test(c)) block('настройки защиты меняет только владелец');
  // Direct runs of the guarded scripts, bypassing npm.
  const pkgFile = path.join(projectDir, '01-Application', 'package.json');
  try {
    const scripts = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).scripts || {};
    for (const [name, body] of Object.entries(scripts)) {
      if (!/(:upgrade|^storage:init|^staff:|^data:backup|^app:package)$/.test(name)) continue;
      const file = String(body).match(/scripts\/[\w.-]+\.(m?js|ts)/);
      if (file && c.includes(path.basename(file[0])) && /\b(node|tsx|npx|bun|deno|sh|bash|zsh)\b/.test(c)) block(`скрипт ${name} запрещён`);
    }
  } catch { /* package.json unreadable: other layers still apply */ }
}

if (tool === 'Bash') checkCommand(ti.command);
else if (['Read', 'NotebookRead'].includes(tool)) checkPath(ti.file_path || ti.notebook_path, false);
else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) checkPath(ti.file_path || ti.notebook_path, true);
else if (['Grep', 'Glob', 'LS'].includes(tool)) { checkPath(ti.path, false); if (typeof ti.pattern === 'string' && /02-Studio-Data|ReSchuhe-Backups|f81a-canary/.test(ti.pattern) && tool === 'Glob') block('доступ к рабочим данным запрещён'); }
process.exit(0);
