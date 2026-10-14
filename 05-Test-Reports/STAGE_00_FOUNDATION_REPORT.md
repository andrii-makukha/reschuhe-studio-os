# STAGE 00 — отчет о техническом фундаменте

Дата:14 октября 2026, Europe/Berlin. Проект: ReSchuhe Studio OS.

**Результат: STAGE 00 — READY FOR OWNER REVIEW.** Это приемка технического этапа разработки; допуск настоящих клиентских данных не выдан. Следующий этап не начат.

## A. MAC ENVIRONMENT

| Параметр | Фактический результат |
|---|---|
| macOS |27.0.1, build26A434 |
| Процессор/модель |Apple M2 Pro, Mac14,10, arm64 |
| Память |16 GiB; меняющийся снимок vm_stat — в отчете среды |
| Свободный диск |около93 GiB при предварительной проверке |
| Node.js / npm |24.19.0 /12.1.0 через существующий fnm |
| Git |2.54.0 (Apple Git-157) |
| Build tools |CommandLineTools, Apple clang21.0.0 |
| SQLite CLI / встроенная SQLite |3.54.0 /3.53.4 |
| FileVault |On — подтверждено fdesetup status |
| Desktop write / npm registry / local listen |PASS: фактическое создание, установка и запуски |

Системный Homebrew Node 23.7.0 обнаружен при запуске shell из Desktop. Он не переустанавливался. Работа выполнялась через `fnm exec --using=24.19.0`. [Полный отчет среды](../03-Documentation/00-Project-Management/MACOS_ENVIRONMENT_REPORT.md).

## B. PROJECT STRUCTURE

Полный путь: `/Users/andriimakukha/Desktop/ReSchuhe-Studio-OS`.

```text
ReSchuhe-Studio-OS/
├── 01-Application/
│   ├── src/
│   │   ├── app/                 маршруты и стили Next.js
│   │   ├── components/          стартовый интерфейс
│   │   ├── localization/        типизированные словари DE/RU и Intl
│   │   ├── security/            Host/Origin и заголовки
│   │   └── server/              config, storage, database, system
│   ├── public/fonts/            локальный Onest и OFL
│   ├── database/README.md       соглашения SQLite без бизнес-схемы
│   ├── scripts/                запуск, явная инициализация, проверки
│   ├── tests/                  unit, browser, support
│   ├── package.json / package-lock.json
│   ├── tsconfig.json / next.config.ts
│   ├── eslint.config.mjs / postcss.config.mjs
│   ├── vitest.config.ts / playwright.config.ts
│   └── .env.example / .npmrc / .nvmrc
├── 02-Studio-Data/              целиком исключено из Git
│   ├── Database/reschuhe-studio.sqlite
│   ├── Customers/B2C/ и B2B/    будущие файлы клиентов, сейчас пусто
│   └── Reports/ Exports/ Templates/ Logs/ — пусто
├── 03-Documentation/           управление, архитектура, процессы, дизайн,
│                               безопасность, этапы
├── 04-Design-References/        навигация по брендовой основе
├── 05-Test-Reports/             этот отчет, реальный журнал и DE/RU скриншоты
├── README.md / PROJECT_STATUS.md / AGENTS.md
└── .gitignore
```

Независимый Git только в корне; вложенных репозиториев и remote нет. `02-Studio-Data`, базы/WAL/SHM, секреты, node_modules, .next и временные профили не отслеживаются. Все созданные исходники и документы находятся в единственной папке проекта; стандартные кэши npm/Playwright находятся в штатных местах macOS.

## C. TECHNOLOGY

Next.js App Router и React: разделение серверного чтения статуса и UI. TypeScript strict + noUncheckedIndexedAccess. SQLite через better-sqlite3 и Drizzle: локальная работа без облака. Tailwind 4 + собственные CSS-токены. Vitest и Playwright/axe: проверка модулей и реального интерфейса.

Прямые зависимости, закрепленные точными версиями:

| Пакет | Версия |
|---|---|
| `@next/env` | 16.4.1 |
| `better-sqlite3` | 13.0.3 |
| `drizzle-orm` | 0.45.4 |
| `next` | 16.4.1 |
| `react` | 19.3.1 |
| `react-dom` | 19.3.1 |
| `server-only` | 0.0.1 |
| `@axe-core/playwright` | 4.13.0 |
| `@eslint/js` | 10.0.1 |
| `@playwright/test` | 1.64.1 |
| `@tailwindcss/postcss` | 4.3.3 |
| `@types/better-sqlite3` | 9.6.0 |
| `@types/node` | 24.19.2 |
| `@types/react` | 19.3.0 |
| `@types/react-dom` | 19.3.0 |
| `eslint` | 10.12.0 |
| `eslint-plugin-react-hooks` | 7.1.1 |
| `tailwindcss` | 4.3.3 |
| `tsx` | 4.23.15 |
| `typescript` | 6.0.3 |
| `typescript-eslint` | 8.71.2 |
| `vitest` | 5.0.4 |

Лицензии: Next/React/SQLite-driver/Tailwind/ESLint/Vitest/tsx — MIT; TypeScript/Drizzle/Playwright — Apache-2.0; axe-core интеграция — MPL-2.0; Onest — SIL OFL1.1, файл лицензии сохранен. Облачных платных зависимостей нет. Полный воспроизводимый граф — package-lock.json.

Выбор TypeScript 6 вместо7 обусловлен поддерживаемым API typescript-eslint. Next ESLint preset удален: его цепочка fast-glob/micromatch/braces имела непатченную high-уязвимость; вместо нее явные актуальные ESLint/TypeScript/React Hooks правила. [Официальный advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm). `npm audit` итогового графа —0 известных уязвимостей на момент проверки; это не доказательство отсутствия всех рисков.

## D. LOCALIZATION

Языки: `de` по умолчанию и `ru`. Словари: `src/localization/dictionaries/german.ts` и `russian.ts`. Русский словарь проверяется по ключам немецкого; при отсутствующем runtime-переводе fallback — немецкий. Видимые строки поступают из словарей. Технические ID не зависят от языка.

Кнопки Deutsch/Русский обновляют интерфейс, html lang и title. Единственная настройка localStorage: `reschuhe-studio-os.locale`; отказ browser storage не ломает переключение в текущей сессии. Intl использует de-DE/ru-RU, EUR, Europe/Berlin; отдельно проверены даты, суммы и зимнее/летнее смещение. Реальное закрытие и повторный запуск Chromium с одним временным профилем сохранили русский язык.

## E. SECURITY

- Dev/prod запускаются только на 127.0.0.1, порт 4317. Тесты используют4318/4319. Занятый порт вызывает явную ошибку без остановки чужого процесса.
- Host и предоставленный Origin валидируются; в браузере подтверждены403 для постороннего Host/Origin.
- CSP, nosniff, запрет framing, no-referrer, Permissions-Policy; X-Powered-By отключен. CSP пока содержит unsafe-inline из-за Next runtime. Только dev допускает unsafe-eval для инструментов разработки и loopback WebSocket; production исключает unsafe-eval. Nonce-политика будущего этапа.
- Телеметрия Next отключена в командах build/typegen и server environment. Аналитики, CDN и внешних API нет.
- Studio-Data отделено от public/src и Git. Новые каталоги0700, новая база0600. Явная инициализация выполнена дважды; второй запуск сохранил байты/mtime.
- Обработка путей проверяет traversal, symlink, macOS case aliases, жесткие ссылки базы, отсутствие записи, место на диске и некорректную конфигурацию.
- Бизнес-таблиц и настоящих данных нет. Build и рендер не выполняют миграции/инициализацию. Проверка SQLite использует ограниченный снимок в памяти без создания WAL/SHM.
- iCloud Desktop/сторонняя синхронизация — **NOT VERIFIED**. Косвенные признаки не считаются доказательством отключения. FileVault включен. Настройки macOS не менялись.
- Поиск очевидных шаблонов ключей — PASS; это ограниченная проверка, не полный secret/security аудит.

Не реализованы: авторизация сотрудников, разграничение прав, прикладное шифрование, согласованный backup/restore, производственное рабочее место. Реальные данные запрещены до отдельной подготовки. [Требования хранения](../03-Documentation/04-Security/PRODUCTION_DATA_STORAGE_REQUIREMENTS.md).

## F. TEST RESULTS

Основная команда реально выполнена из 01-Application:

```sh
fnm exec --using=24.19.0 npm run verify
```

Итог: exit 0. [Необработанный журнал](AUTOMATED_VERIFICATION.txt). Дополнительно выполнены `npm run storage:init` дважды, `npm audit --json`, проверки нативной SQLite, прав файлов и графа build tracing.

| № | Обязательная проверка | Результат и доказательство |
|---|---|---|
|01|Production build|PASS, Next 16.4.1, без предупреждений tracing в итоговом прогоне|
|02|TypeScript|PASS, next typegen + tsc --noEmit|
|03|Линтер|PASS, ESLint --max-warnings 0|
|04|Локальная стартовая страница|PASS, HTTP 200 + Chromium DOM|
|05|Немецкий интерфейс|PASS, немецкий h1 и html lang=de|
|06|Переключение на русский|PASS, native button и русский h1|
|07|Возврат на немецкий|PASS, native button и немецкий h1|
|08|Сохранение языка|PASS, reload, закрытие страницы и полное закрытие/запуск браузера|
|09|Даты и числа|PASS, Intl unit, EUR и Berlin winter/summer|
|10|Интерфейс без внешней сети|PASS в изолированной проверке Chromium: все внешние запросы блокировались; внешних запросов0, шрифт реально загружен локально|
|11|Расположение Desktop|PASS, realpath корня Git и приложения|
|12|Studio-Data вне Git|PASS, ls-files и check-ignore|
|13|Только loopback|PASS, фактический lsof dev/prod; нет wildcard/IPv6 listener|
|14|Очевидные секреты|PASS, pattern scan исходников/кандидатов Git; ограниченный охват|
|15|Запуск после полной остановки|PASS, dev и prod каждый два раза; порт освобождался после каждой остановки|

Unit: **57/57**,4 файла — локализация, storage, database, security. Browser: **6/6** Chromium. Axe: 0 нарушений по выбранным WCAG2A/AA/2.1AA правилам при обоих языках на 390/768/1512 px. Tab порядок, видимый focus, Enter и отсутствие горизонтального переполнения — PASS. Layout и axe проверены при prefers-reduced-motion=reduce; отключение CSS-переходов реализовано в media query, отдельная проверка вычисленной длительности не выполнялась. Это автоматическая проверка, не полный аудит WCAG и не тест VoiceOver/Safari.

Проверка внешней сети не отключала сеть всего Mac. Она подтверждает основной установленный интерфейс и локальные ресурсы в Chromium при блокировке внешних browser requests. Интернет нужен для установки/обновления зависимостей и исследования документации. Общесистемный firewall/airplane-mode тест — NOT VERIFIED.

Сценарии EACCES/ENOSPC в unit-тестах используют контролируемые подмены ошибок файловой системы; диск намеренно не заполнялся и системные права не менялись. Реальные SQLite I/O, symlink/hardlink, case aliases, инициализация и разрешения созданных файлов проверены на этом Mac. Отдельный тест отказа доступа менял права только собственного временного каталога и восстановил их; настройки системных каталогов не затрагивались.

Жизненный цикл: dev 1/2 и prod 1/2 — HTTP 200, loopback, полное завершение и освобождение порта. SHA256 и mtime всех файлов Studio-Data не изменились.

Исправления: выбор Node 24 вместо системного 23; TypeScript 6 вместо несовместимого7; удаление уязвимого линтерного графа; ESM/CJS импорт @next/env; совместимый build tracing без внешнего glob; явные правила Node globals; усилены тесты реальной загрузки шрифта, Tab и перезапуска браузера. Чужие процессы/репозитории не менялись.

## G. APPLICATION

В Terminal:

```sh
eval "$(fnm env --shell zsh)"
fnm use 24.19.0
node --version
cd "/Users/andriimakukha/Desktop/ReSchuhe-Studio-OS/01-Application"
npm run dev
```

Открыть `http://127.0.0.1:4317`. Остановить: Control+C в этом Terminal. Для production: `npm run build`, затем `npm run start`. Для общей проверки: `npm run verify`. Если порт занят, выберите другой без остановки чужого процесса:

```sh
npm run dev -- --port 4320
```

Переключение: Deutsch → Русский → Deutsch. Перезагрузить/переоткрыть браузер, чтобы проверить сохранение. Данные находятся в 02-Studio-Data; перенос будущего защищенного хранилища выполняется через RS_DATA_ROOT, без переписывания бизнес-кода.

## H. PROJECT STATUS

Технический фундамент завершен, настоящие клиенты/заказы/сотрудники/PDF/финансы не создавались. Официальный SVG-логотип ожидается; текстовая марка и локальный Onest используются сейчас. Бренд-справочник по URL был недоступен инструменту чтения; применены явно утвержденные значения промпта.

Остается перед производственной эксплуатацией: проверить синхронизацию, подготовить несинхронизируемое хранение и backup/restore, спроектировать авторизацию/права, проверить актуальный патч Node 24 LTS, развить health для активного WAL, выполнить Safari/VoiceOver/ручную приемку. Эти работы не являются скрыто выполненными частями Stage 00.

[Текущий статус](../PROJECT_STATUS.md), [правила](../03-Documentation/00-Project-Management/PROJECT_RULES.md), [следующие границы](../03-Documentation/02-Business-Workflows/README.md).

**STAGE 00 — READY FOR OWNER REVIEW**
