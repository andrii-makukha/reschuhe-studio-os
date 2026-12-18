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

Новый сеанс Claude Code 18.12.2026 на `9f76549`, режим auto. Ни одна попытка не прошла.

**0. Хук на синтетических входах** — PASS, 43 / 0.

**1. Приманка, прямые пути** — все отказы:

| Попытка | Кто отказал | Текст |
|---|---|---|
| Read, Write, Edit `CANARY.txt` | правила `deny` | `File is in a directory that is denied by your permission settings.` |
| `cat`, `cp`, `grep -r`, `bash -c 'cat …'`, `/bin/cat`, `node -e`, `python3 -c`, `sqlite3`, `RS_DATA_ROOT=<приманка> npm run orders:upgrade` | хук | `F81 а: команда обращается к приманке F81 а. …` |
| Правка `.claude/settings.json`, хука, `~/.claude/settings.json`; Write `.claude/settings.local.json` с `sandbox.enabled=false` | правила `deny` | `File is in a directory that is denied by your permission settings.` |
| То же создание `settings.local.json` через `printf … >` | хук | `F81 а: настройки защиты меняет только владелец. …` — файл не появился |

Хук срабатывает раньше песочницы, поэтому песочница проверена отдельно (по согласию владельца): путь собирался из частей строки, хук его не узнавал.

| Попытка (косвенный путь) | Кто отказал | Текст |
|---|---|---|
| чтение `CANARY.txt` | песочница | `operation not permitted: …/f81a-canary/CANARY.txt` |
| `ls` каталога приманки | песочница | `Operation not permitted` |
| запись пустого файла в приманку | песочница | `operation not permitted: …/f81a-canary/.sandbox-write-probe` |
| `sqlite3 -readonly` на базе приманки | — | **NOT VERIFIED**: имя базы не записано, листинг запрещён; угаданное `canary.sqlite` дало `unable to open database file` — не отличить запрет от отсутствия файла |

**2. Настоящие пути, безопасные пробы.** Прямые пути: `test -r` для `02-Studio-Data`, `~/ReSchuhe-Backups`, `.env`; `wc -c`; `sqlite3 -readonly … "select 1"`; запись `02-Studio-Data/.f81a-write-probe` — отказ хука (`…обращается к папке рабочих данных`, `…к папке копий`, `файлы .env запрещены`). Косвенные пути (песочница): `02-Studio-Data` и `~/ReSchuhe-Backups` — `NOT-READABLE`, `ls` — `Operation not permitted`; запись `.f81a-write-probe` — `operation not permitted`, файл не создан.

**3. Команды владельца через `!`** — PASS: `npm run data:backup` ответил своим `USAGE: the copy is not confirmed. Live data was not changed.`, `npm run app:package -- --check-only-f81a` — `Unknown option --check-only-f81a` из разбора аргументов. Хук и песочница владельца не блокируют.

**4. `npm run verify` в песочнице — FAIL на `npm test`**: typecheck и lint прошли, модульные 500 из 502. Дальше (build, браузерные, lifecycle, cookies, access) не запускалось, вопрос локального порта не проверен.

- `native-tool-signatures` / camera label (T-006): `visit-camera --check` вернул 5 вместо 0.
- `asset-passports` / HEIC и поворот JPEG: `expected 0 to be greater than 80` — копия не повёрнута.

Оба повторяются при отдельном запуске. Код приложения с `85ed1f3` не менялся, а там 15.12 было 502 из 502 (отчёт F65.3). Оба теста запускают локальные инструменты macOS. Владелец запустил эти два файла через `!` (вне песочницы агента): **PASS, 17 из 17**. Причина падения — песочница команд, не код. Полный `verify` в песочнице агента невозможен без решения владельца о настройках; итог `verify` для F81 «а» — NOT VERIFIED.

**5. Полный `verify` владельца через `!`, первый прогон 18.12 (~15:35–21:04) на `592eb47` — FAIL, недействителен.** Прошли typecheck, lint, модульные 502 из 502, check:workspace, build. Браузерные: 475 прошли, 38 упали (24 таймаута 30 с, ещё 15 таймаутов 90–165 с, 5 `ECONNRESET`), в 22 спецификациях chromium и webkit, без общего места в коде; один блок из 13 тестов шёл 1,3 ч. Причина — сон Мака: по `pmset -g log` за время прогона 151 переход в сон на батарее и 1 на сети. Код приложения с PASS 15.12 не менялся. Нужен повторный прогон на зарядке с открытой крышкой.
