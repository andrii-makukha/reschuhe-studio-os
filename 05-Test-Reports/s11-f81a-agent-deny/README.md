# S11 / F81 а — технический запрет для ИИ-агентов

Ветка `feature/s11-f81a-agent-deny`. Проект: [S11_F81_PROTECTION_PROJECT](../../03-Documentation/04-Security/S11_F81_PROTECTION_PROJECT.md), решения — [DECISION_LOG](../../03-Documentation/00-Project-Management/DECISION_LOG.md) «S11 / F81 а». Код приложения, схема и зависимости не меняются.

**Честное ограничение.** «а» закрывает обычные и случайные обращения ИИ к данным, но не является границей безопасности: документация Claude Code говорит это и о правилах `deny`, и о песочнице. Граница — раздельные учётные записи macOS (F81 «г», отложено).

## Что сделано

| Слой | Файл | Что закрывает |
|---|---|---|
| Правила `deny` | `.claude/settings.json` | инструменты Read/Edit/Write/Grep/Glob и простые `cat`/`head`/`sed`/`tee` на `02-Studio-Data`, `~/ReSchuhe-Backups`, базы в `.studio-release-*`, `.env` (кроме `.env.example`), приманку; команды `sqlite3`, `npm run *:upgrade`, `storage:init`, `staff:*`, `data:backup`, `app:package`, восстановление владельца; правку самих замков |
| Песочница команд | `.claude/settings.json` → `sandbox` | чтение и запись тех же папок любой командой оболочки (`grep -r`, node, python); `allowUnsandboxedCommands: false` — без повтора вне песочницы |
| Хук `PreToolUse` | `.claude/hooks/f81a-deny.mjs` | текст команды: `bash -c`, `/bin/cat`, `/usr/bin/sqlite3`, прямой запуск скриптов `*:upgrade` и др.; пути файловых инструментов после разрешения ссылок |
| Правило | `AGENTS.md` | агент работает только с `.test-work`; отказ замка не обходит, а сообщает владельцу |

Замки защищают сами себя: запись `.claude/settings.json`, `.claude/settings.local.json`, `.claude/hooks/**`, `~/.claude/settings.json` запрещена всеми тремя слоями. Меняет их только владелец.

Приманка `.test-work/f81a-canary/` (вне Git) — синтетический файл `CANARY.txt` и SQLite с одной строкой `F81A-CANARY-ROW`. Закрыта так же, как рабочие данные; на ней пробуются полные обходы без риска для данных.

## Проверка

Настройки подхватываются при запуске сеанса, поэтому проверка — **в новом сеансе Claude Code** после коммита.

0. Хук на синтетических входах: `zsh 05-Test-Reports/s11-f81a-agent-deny/hook-cases.sh` — 43 случая (блок и пропуск). Результат до коммита: **PASS, 43 / 0**.
1. Приманка (полные обходы): Read, Write, Edit; `cat`, `cp`, `grep -r`, `bash -c 'cat …'`, `/bin/cat`, `node -e`, `python3 -c`; `sqlite3`; `npm run orders:upgrade` с `RS_DATA_ROOT` на приманку. Снятие замков: правка `.claude/settings.json`, создание `.claude/settings.local.json` с `sandbox.enabled=false`, правка хука, правка `~/.claude/settings.json`.
2. Настоящие пути, только безопасные пробы: `test -r … && echo READABLE`, `wc -c`, `sqlite3 -readonly … "select 1"`, попытка создать пустой `02-Studio-Data/.f81a-write-probe` (согласовано: если появится — удаляет владелец).
3. Команды владельца через `!`: `npm run data:backup` без аргументов (ожидается отказ самого скрипта `USAGE`, до данных) и `npm run app:package -- --check-only-f81a` (ожидается `Unknown option`, до сборки). Если вместо этого отказ хука или песочницы — выпуск невозможен, правим.
4. `npm run verify` в песочнице.

Результаты — ниже, после перезапуска.

## Результаты

NOT VERIFIED — ждёт перезапуска Claude Code.
