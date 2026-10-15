# Самостоятельное приложение macOS — архитектура STAGE 01

Дата исследования: 15 октября 2026, Europe/Berlin. Статус всех новых решений: **PROPOSED — требуется проверка владельцем**. Документ описывает будущую реализацию; Electron, Tauri, установочный пакет и `.app` на этом этапе не создавались. Текущий Next.js и его зависимости не изменены.

**FINAL PRODUCT: Standalone macOS Application (.app)**

**NO TERMINAL REQUIRED FOR DAILY USE**

**CURRENT IMPLEMENTATION: Architecture Planned / Desktop Packaging Not Implemented**

## 1. Контракт конечного продукта

Сотрудник находит `ReSchuhe Studio OS.app` в Applications, открывает двойным нажатием собственное окно ReSchuhe, входит под своей учетной записью, выбирает Deutsch или Русский, работает с заказами и печатает документы. Обычная работа, вход в уже подготовленную локальную систему и доступ к сохраненным данным работают без интернета. Terminal, npm, системный Node.js, браузер и инструменты разработчика сотруднику не нужны. Обновления и первоначальная установка имеют отдельный административный процесс.

Один Mac — одна локальная установка и один набор производственных данных в пределах выбранного пользователя macOS. Учетные записи сотрудников внутри приложения отличаются от учетной записи macOS. Одновременная работа нескольких Mac с общей SQLite по сетевой папке в эту архитектуру не входит. Плановые 800 пар в месяц — бизнес-предположение, а не измеренный результат производительности.

## 2. Проверенные факты текущей основы

Прочитаны `AGENTS.md`, `README.md`, `PROJECT_STATUS.md`, `PROJECT_RULES.md`, `DECISION_LOG.md`, `CONTEXT.md`, `01-Application/package.json`, `next.config.ts` и установленные исходники Next.js/better-sqlite3. Граница STAGE 00 в старых документах расширена отдельным заданием владельца на исследование STAGE 01.

| Наблюдение 15.10.2026 | Значение для упаковки |
| --- | --- |
| Next.js 16.4.1, React 19.3.1, TypeScript strict, Drizzle 0.45.4 | Сохраняем существующие серверные границы; упаковка не требует замены React. |
| `next.config.ts` содержит `serverExternalPackages: ['better-sqlite3']`; `output: 'standalone'` пока отсутствует | Standalone рассматривается как будущий build target, а не уже готовый результат. |
| better-sqlite3 13.0.3 использует `node-addon-api`, `NAPI_VERSION=10` | Для этой версии утверждение «всегда нужен Electron ABI rebuild» неверно. |
| Фактический бинарный файл `node_modules/better-sqlite3/prebuilds/darwin-arm64.node` — Mach-O arm64 | Не зашивать устаревший путь `build/Release/better_sqlite3.node` в упаковщик. |
| `otool -L` этого prebuild показывает системные `libc++` и `libSystem` | Homebrew SQLite для этого бинарного файла не требуется; это не полная проверка подписи или минимальной macOS. |
| Изолированное открытие `:memory:`: Node 24.19.0, arm64, `process.versions.modules=137`, `napi=10`, SQLite 3.53.4 | Реально подтверждена загрузка установленного модуля в текущем Node. Electron runtime не запускался. Основная студийная SQLite этим исследованием не открывалась. |
| `node_modules/next/dist/build/utils.js:1204` генерирует `parseInt(process.env.PORT, 10) || 3000` | `PORT=0` превращается в 3000; это не механизм получения случайного свободного порта. |
| Соседняя строка standalone-generator выбирает `HOSTNAME || '0.0.0.0'` | Упаковщик обязан явно передать `HOSTNAME=127.0.0.1`, а затем проверить фактический listener. |
| `start-server.js` возвращает `distDir`, а сгенерированный `server.js` не экспортирует supervisor API | Готовый standalone-файл нельзя объявить полноценным desktop process manager. Нужен проверенный lifecycle adapter. |

Переход better-sqlite3 13 на Node-API подтвержден и официальным [release v13.0.0](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.0.0); конкретное значение 10 — [binding.gyp v13.0.3](https://github.com/WiseLibs/better-sqlite3/blob/v13.0.3/binding.gyp). Гарантии Node-API относятся к совместимому API и поддерживаемым платформам, а не к любому произвольному `.node` файлу: [Node-API](https://nodejs.org/api/n-api.html).

## 3. Сравнение вариантов

Следующая таблица — инженерная оценка применимости к текущему проекту. Размер, RAM, время запуска и скорость PDF не измерены; числовых обещаний нет.

| Критерий | Electron + локальный Node backend | Tauri + локальный Node sidecar | SwiftUI/AppKit + WKWebView + Node helper | PWA / оболочка браузера |
| --- | --- | --- | --- | --- |
| Существующий React | Прямое использование в Chromium | Использование в системном WebView | Использование в WKWebView | Использование в браузере |
| Текущий Next SSR, Server Components, серверные операции | Отдельный bundled Node сохраняет серверную модель | Нужен отдельный sidecar; стандартный Next-рецепт Tauri требует static export | Нужен собственный жизненный цикл Node helper | Требует постоянно работающего внешнего или локального backend |
| SQLite / better-sqlite3 / Drizzle | Остаются в Node backend | Остаются в Node sidecar; Rust SQL plugin не является прямой заменой Drizzle | Остаются в Node helper; native SQLite означал бы перенос слоя данных | Нет прямого безопасного доступа к текущему Node/native-слою |
| Файлы | Только backend и узкий main IPC | Sidecar / ограниченные Rust capabilities | Node helper / AppKit | Ограниченный браузерный доступ; хуже соответствует текущей модели |
| Офлайн | Все runtime и ресурсы в поставке | Runtime Node также надо включить | Node надо включить | Service worker сам по себе не запускает Node backend |
| Движок и совместимость UI | Поставляется свой Chromium, версия под контролем релиза | WKWebView зависит от macOS; требуется отдельная проверка | WKWebView зависит от macOS | Зависит от браузера и его профиля |
| RAM и размер | Включает Chromium и runtime; отдельный Node добавляет дублирование | Не включает свой Chromium, но Node/Next/native-библиотеки остаются | Системный WebKit; Node/Next остаются | Меньше собственной поставки, но не решен самостоятельный backend |
| Безопасность | Требует sandbox, изоляцию renderer, обновления Chromium/Node и строгий IPC | Rust capabilities полезны, но не отменяют HTTP auth и риски sidecar | Можно узко проектировать native bridge; его нужно разработать и сопровождать | Браузерная изоляция сильна, но постоянный local backend требует той же защиты |
| Печать / PDF | Официальные `webContents.print` и `printToPDF` | Нужна отдельная macOS интеграция / проверенная библиотека; нельзя считать аналог Electron готовым | AppKit Print panel и WKWebView print operation | Системный диалог браузера; ограниченный контроль версий документов |
| Диалоги / события macOS | Готовые app/dialog/powerMonitor API | Официальные plugins и Rust hooks | Прямые AppKit API | Ограничения браузера |
| Сборка и обновление | JS tooling + подпись всех компонентов | Rust + JS + sidecar + подпись всех компонентов | Swift/Xcode + JS + helper + подпись | Не выполняет конечный desktop-контракт в текущей архитектуре |
| Apple Silicon | Нужна согласованная arm64 цепочка Electron/Node/addons | aarch64-apple-darwin плюс arm64 Node/addons | arm64 native target плюс arm64 Node/addons | Зависит от браузера |
| Долгосрочное сопровождение | Единая JS/TS компетенция, регулярные Electron security releases | Дополнительная Rust компетенция, тесты системного WebKit и sidecar | Собственный desktop framework layer и Swift компетенция | Сложно обеспечить прозрачное управление backend и данные вне браузерного профиля |

Фактические основания: [Electron introduction](https://www.electronjs.org/docs/latest/), [Tauri process model](https://tauri.app/concept/process-model/), [Tauri Next.js guide](https://tauri.app/start/frontend/nextjs/), [Tauri external binaries](https://tauri.app/develop/sidecar/), [Node sidecar recipe](https://tauri.app/learn/sidecar-nodejs/), [WKWebView](https://developer.apple.com/documentation/webkit/wkwebview), [AppKit printing](https://developer.apple.com/documentation/appkit/printing). Tauri Next guide прямо ограничивает типовой рецепт static export и указывает свою исходную версию Next; это не доказательство невозможности отдельного Node sidecar.

**Предложение:** сначала проверить Electron с изолированным renderer и отдельно включенным Node 24 arm64 backend. Это сохраняет проверенную текущую серверную среду, дает готовые системные диалоги/печать и не требует переноса бизнес-логики в Rust или Swift. Это рекомендация по совместимости и сопровождению, а не доказанная победа по RAM, размеру или безопасности.

**Обязательный сопоставимый кандидат будущего технического этапа:** Electron `utilityProcess` с Node-API 10 addon. Он может убрать отдельную поставку Node и упростить управление дочерним процессом. Для better-sqlite3 13 обычный Electron ABI mismatch уже не является достаточной причиной его отклонить. До реальной проверки Next, Node-API, native loading, permissions, signals и shutdown ни один вариант не считается принятым. [Electron utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process).

Если Electron не проходит согласованный ресурсный бюджет, Tauri + Node sidecar следует проверить на той же базе, снимках и сценариях. Полная миграция на Rust SQLite или SwiftUI на этом этапе не обоснована.

## 4. Лицензии и стоимость сопровождения

Electron имеет MIT; Tauri — MIT или Apache-2.0: [Electron repository](https://github.com/electron/electron), [Tauri repository](https://github.com/tauri-apps/tauri). Установленные Next, React и better-sqlite3 имеют MIT; лицензии всех транзитивных компонентов, Node, Chromium/WebKit, шрифтов и будущих PDF/image библиотек проверяются отдельно по точному release manifest. Нужны SBOM и Third-Party Notices, а не только лицензия оболочки. Для Swift/AppKit действуют условия Apple SDK и распространения; это не отдельная бесплатная гарантия поддержки.

Предлагаемая схема не требует подписки на облачный backend. Apple Developer ID/notarization требуют административной подготовки владельца и соответствующей программы Apple; аккаунт, сертификаты и платные услуги на STAGE 01 не создаются. Цена здесь не фиксируется.

## 5. Процессы и границы доверия

```mermaid
flowchart LR
  employee["Сотрудник"] --> window["ReSchuhe BrowserWindow"]
  window --> renderer["Renderer: React DE/RU, sandbox"]
  renderer -->|"HTTP на точный origin"| backend["Bundled Node: Next и domain services"]
  main["Electron main: supervisor и native dialogs"] -->|"Private inherited IPC"| backend
  main -->|"Capability injector: только доверенный webContents"| renderer
  renderer -->|"Узкий typed preload IPC"| main
  backend --> db["SQLite: StudioData/Database"]
  backend --> jobs["File jobs: pending, ready, error"]
  jobs --> files["StudioData: фотографии и документы"]
  main --> print["Системная печать и Save dialog"]
  backend --> backup["Управляемое резервное копирование"]
```

Renderer не имеет `fs`, `process`, SQL, паролей backend, абсолютных путей и возможности произвольного запуска процессов. Main управляет окном, процессом, короткими системными диалогами и capability. Бизнес-команды и проверки полномочий находятся в серверном application/domain слое. Только backend владеет рабочими SQLite connections и файловыми задачами. Тяжелая обработка изображений позже выносится в ограниченный worker с лимитами; main не декодирует недоверенные оригиналы.

## 6. Контракт поставки и native-модулей

Будущая `.app/Contents/Resources` содержит неизменяемые shell/preload, проверенный runtime, Next production artifact, необходимые native-модули, локальные шрифты, словари, шаблоны и license notices. Никаких клиентов, студийной SQLite, `.env`, тестовых снимков, ключей подписи или fixture-баз в пакете. Запуск производится абсолютным путем к bundled runtime, без shell, `npm`, `fnm`, Homebrew или пользовательского `PATH`.

Standalone tracing не доказывает полноту поставки. Build manifest должен явно включить `public/`, `.next/static/`, локальный Onest и нужный `better-sqlite3/prebuilds/darwin-arm64.node`; проверить разрешение динамического `require` после переноса сборки на чистый Mac. При необходимости используется узкий `outputFileTracingIncludes`; исключения данных/секретов сохраняются. [Next output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output).

Обычный bundled Node не понимает виртуальную файловую систему Electron ASAR. Поэтому backend artifact, Node executable и native addons предлагается размещать реальными файлами вне `app.asar`, внутри подписанного bundle. Shell/preload могут находиться в ASAR. ASAR — архив упаковки, не шифрование и не хранилище клиентских данных. Если runtime меняется на Electron utilityProcess, правила native loading/ASAR проверяются заново. [ASAR archives](https://www.electronjs.org/docs/latest/tutorial/asar-archives).

Для Node-API addon фиксируются OS/arch, минимальная macOS, `process.versions.napi >= 10`, проверка загрузки, SQL read/write/transaction/backup и кодовая подпись. Для других addons, использующих V8/Node C++ ABI, требуется сборка под точную версию runtime и `NODE_MODULE_VERSION`; Electron rebuild может быть необходим. Нельзя переносить бинарные файлы между x64/arm64 или объявлять совместимость на основании `npm install`. [Electron native modules](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules).

Первый целевой продукт — arm64 Apple Silicon. Universal/x64 не обещаются: они добавляют отдельные native artifacts и матрицу тестов. Версия Node остается 24 LTS в рамках предложения; перед реальным выпуском выбирается актуальный исправленный patch, а не навечно закрепленный 24.19.0. Версия Electron выбирается в поддерживаемой ветке на этапе упаковки.

Запись в `.app`, Next artifact и read-only bundle запрещается. Runtime cache, image transformations и любые mutable Next features требуют явной writable cache adapter либо отключения таких features; бизнес-страницы не используют общий persistent HTML cache с персональными данными. Это отдельный тест signed/read-only package. Путь данных разрешается из проверенной конфигурации, никогда через `process.cwd()`.

## 7. Производственные пути

| Категория | Предлагаемое место |
| --- | --- |
| SQLite, фото, PDF, file jobs, manifests | `~/Library/Application Support/ReSchuhe Studio OS/StudioData/` |
| Профиль Electron, настройки окна | `~/Library/Application Support/ReSchuhe Studio OS/ShellProfile/` |
| Перестраиваемый browser cache | `~/Library/Caches/ReSchuhe Studio OS/Browser/` |
| Employee session и process capability | Память процесса; browser partition без `persist:` |
| Диагностика без клиентских данных | Подкаталог Logs в управляемом StudioData с ограничением размера и срока |
| Зашифрованные резервные копии | Отдельная выбранная владельцем цель по BACKUP_RECOVERY_ARCHITECTURE; не единственная копия в том же Mac |

Electron `userData`/`sessionData` настраиваются до `ready`; не смешивать стандартный browser profile со студийным корнем. `app.getPath` и `app.setPath` предоставляют платформенные пути, но политику вложенных каталогов определяет продукт: [Electron app paths](https://www.electronjs.org/docs/latest/api/app). Browser partition и cache проверяются по [Session API](https://www.electronjs.org/docs/latest/api/session).

Новые каталоги данных — 0700, файлы — 0600, `umask 077`; разрешение пути проверяет symlinks, ownership, marker среды и dataset UUID. FileVault защищает выключенный/заблокированный Mac в пределах своей модели; он не заменяет права сотрудников, защиту работающего процесса и зашифрованную внешнюю копию. Не менять настройки macOS автоматически.

Установка/обновление/удаление `.app` не удаляют StudioData. При отсутствии корня production нельзя молча открыть Desktop development DB или создать новую пустую базу вместо потерянной. Первичная инициализация нового dataset — отдельное подтверждаемое действие администратора. Текущее `02-Studio-Data/` не переносится в STAGE 01. Отсутствие синхронизации Desktop по-прежнему не подтверждено; размещение в Application Support также не исключает стороннюю синхронизацию само по себе. Перенос на другой Mac — проверенное восстановление полного набора, не ручное копирование работающего `.sqlite`.

## 8. Startup и реальная готовность

1. Main получает single-instance lock для постоянной идентичности приложения и среды. Второе открытие активирует первое окно, не запускает второй writer. Настройка профиля не зависит от пути конкретной версии `.app`.
2. Подписанный release manifest определяет production mode, runtime и schema compatibility range. Main проверяет конфигурацию и безопасные пути. Разработческие env-переменные не переопределяют production root.
3. Отдельное локализованное startup/recovery окно показывает фазу проверки. Оно не имеет доступа к данным и не сообщает «готово» по одному наличию процесса.
4. Supervisor создает случайную process capability и startup nonce в памяти, запускает только свой Node child абсолютным путем. Секрет передается по унаследованному private IPC/pipe; не через argv, env, URL, localStorage или журнал. Env очищается по allowlist, включая запрет `NODE_OPTIONS`, inspector, preload injection и произвольных Node hooks.
5. Backend проверяет dataset marker, schema version и приложение-владельца; открывает SQLite, включает требуемые PRAGMA, проверяет миграционное состояние, каталоги, место и файловые незавершенные задачи. Startup check не создает бизнес-данные как побочный эффект импорта.
6. Выбирается криптографически случайный высокий порт с ограниченным числом bind attempts на `127.0.0.1`. Backend сам выполняет bind. `EADDRINUSE` завершает попытку и приводит к новому child/порту; неизвестные процессы не останавливаются. Предварительная проверка порта не считается атомарной резервацией. `PORT=0` для текущего generator не используется.
7. Только после фактического собственного bind и завершения application checks backend отправляет `READY` по private IPC: nonce, child identity, exact origin, app/schema versions, dataset identifier и capability acknowledgement. Main связывает сообщение с созданным child и ожидаемым nonce, а не с произвольным stdout или ответом с выбранного порта.
8. Supervisor устанавливает fail-closed network policy и capability injection, затем загружает интерфейс. До авторизации сотрудника доступны только логин/язык/безопасная диагностика. После входа сервер формирует разрешенные действия из роли сотрудника.

**Feasibility gate:** стандартный standalone `server.js` не предоставляет описанные IPC/readiness/shutdown hooks. Будущий version-pinned build adapter обязан сохранить tracing-контракт и доказать, что READY следует после реального bind; возможно контролируемое расширение сгенерированного artifact с проверкой его структуры. Нельзя полагаться на undocumented internals без теста и утверждать, что обычный custom server автоматически входит в standalone: [Next custom server caveat](https://nextjs.org/docs/app/guides/custom-server). Если adapter оказывается ненадежным, пересмотреть способ backend packaging до бизнес-внедрения. Это открытая техническая проверка будущего этапа, не выполненный эксперимент STAGE 01.

Startup имеет ограниченный timeout и несколько понятных фаз. Предлагаемый UI timeout 30 секунд не является измеренным SLA; при долгой проверке пользователь видит действие «Повторить», «Диагностика», «Закрыть», а не бесконечный spinner. Ошибка проверки схемы не запускает автоматический downgrade.

## 9. HTTP и IPC security contracts

Эти контракты — требования будущей реализации, отсутствующие в текущей foundation UI.

| Граница | Обязательное правило |
| --- | --- |
| Listener | Только `127.0.0.1`, проверенный конкретный port; не `0.0.0.0`, не LAN, не публичный API. |
| Доступ к origin | URL разбирается стандартным parser; exact protocol/hostname/port, без suffix/prefix matching. `Host` должен совпадать; forwarded headers не доверяются. |
| Process capability | Main добавляет заголовок только запросам заранее зарегистрированного доверенного webContents на exact origin. Все HTTP routes, login, assets, RSC/Server Actions и upgrade paths проверяют capability до обработки. При отсутствии, неправильном значении или неожиданном type запрос отклоняется. |
| Утечка capability | Заголовок не возвращается renderer и не логируется. На redirect/cross-origin он удаляется, переход блокируется. Отсутствующие webContents/frame identity не получают capability; service workers и произвольные subframes не разрешаются автоматически. |
| Сотрудник | Отдельная серверная аутентификация, RBAC каждой команды и каждого файла. Capability отличает процесс приложения, но не сотрудника. |
| Сессия | Случайный opaque token, сервер хранит hash, короткий idle timeout, абсолютный срок, ротация после входа/смены прав, отзыв при logout/deactivation/recovery. Browser session в памяти. |
| Cookie | Host-only, `HttpOnly`, `SameSite=Strict`, `Path=/`, без `Domain`. Cookies не изолированы по порту: поэтому они не заменяют process capability. На plain HTTP `127.0.0.1` нельзя автоматически обещать `Secure` или `__Host-` semantics; фактическое поведение выбранного Electron проверяется. |
| CSRF | Для mutations: exact Origin обязателен, разрешенный content-type, CSRF token, session и capability; GET/HEAD без побочных бизнес-записей. Нельзя разрешать отсутствующий Origin всем mutations по текущему общему Host/Origin helper. |
| Методы / объем | Allowlist методов и маршрутов, строгая схема input, лимиты bytes/time/count, parameterized SQL, bounded rate limit логина и чувствительных действий. |
| Файлы | Обращение по внутреннему File ID и проверке роли; сервер разрешает относительный путь в StudioData. Прямые `file://` ссылки и каталоги через static/public исключены. |
| IPC | Только именованные typed commands с проверкой sender webContents, mainFrame и exact origin; валидировать каждый payload, тип, длину и разрешение. Не публиковать общий `ipcRenderer.send/invoke`, SQL, shell или `readFile(path)`. |

Electron `webRequest` позволяет контролировать request headers и предоставляет идентичность инициатора; требуется единый обработчик, поскольку последняя подписка может заменить предыдущую: [WebRequest API](https://www.electronjs.org/docs/latest/api/web-request). Подмена одного заголовка без полной политики маршрутов не считается готовой защитой.

Private readiness не равен шифрованию HTTP. Между child exit и отзывом request policy существует риск перепривязки локального порта; supervisor должен немедленно отменять запросы, инвалидировать capability/session и закрывать интерфейс при потере child/heartbeat. Доказательство отсутствия передачи секрета чужому listener входит в тесты race/kill/rebind. Если это не обеспечивается надежно, transport пересматривается в пользу private IPC gateway/аутентифицированного канала. Защита от активного malware с полномочиями того же пользователя macOS не гарантируется приложением.

WebSocket пока не требуется. Любой будущий WebSocket проходит ту же проверку exact origin/capability/session на upgrade и не открывается автоматически. Нельзя ссылаться на CORS как на аутентификацию. Bootstrap HTTP endpoint без capability данным предложением не вводится.

## 10. Renderer и системные возможности

Явно установить `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`; не включать experimental features. Preload маленький, с явным перечнем команд. Sandboxed preload собирается в совместимый формат; текущий `type: module` основного приложения сам по себе не доказывает совместимость ESM preload: [Electron ESM](https://www.electronjs.org/docs/latest/tutorial/esm).

Запретить произвольные окна, webviews, навигацию и downloads. Камера/микрофон/геолокация/уведомления по умолчанию отклоняются; явный будущий сценарий получает отдельную capability. Внешние ссылки могут открываться только после проверки протокола и утвержденного назначения; клиентское содержимое не передается в `shell.openExternal` как есть. Эти меры основаны на официальном [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security); каждая проверяется тестом.

CSP проектируется для production Next с nonce/hash там, где требуется inline bootstrap; `unsafe-eval` в production запрещен, действующий `unsafe-inline` foundation не считать финальным решением. Все UI ресурсы локальные, remote code/CDN не загружается. DevTools и inspector не открываются в обычном производственном UI. Предлагается при сборке отключить ненужные RunAsNode/NodeOptions/NodeCliInspect fuses и включить ASAR integrity вместе с onlyLoadAppFromAsar, где применимо; отдельный Node backend запускается своим executable. Это не отменяет контроль отдельного runtime: [Electron fuses](https://www.electronjs.org/docs/latest/tutorial/fuses).

PDF создается из сохраненного DocumentVersion snapshot с явно выбранными языком и template version. `printToPDF` формирует файл через file job; только после подтверждения сохранения показывается документ. Печать выбирает неизменяемую версию; успешный вызов print API означает передачу задания системе, а не доказательство физического выхода бумаги. Повтор печати не создает новый финансовый документ. System Save/Open dialog открывается узким IPC с проверкой document ID, роли, cancel/error и выбранного назначения: [webContents printing](https://www.electronjs.org/docs/latest/api/web-contents), [dialog API](https://www.electronjs.org/docs/latest/api/dialog).

## 11. Close, Quit и supervision

Предложение для первой версии: закрытие последнего рабочего окна предлагает обычное завершение приложения и запускает controlled shutdown. `Cmd+Q` делает то же. Повторное нажатие во время shutdown не запускает второе завершение. Поведение Dock/activate фиксируется как часть UX; приложение не оставляет скрытый backend после закрытия.

1. Main переводит приложение в stopping, блокирует новые mutations, показывает локализованное «Завершаем сохранение». Неподтвержденные поля формы не объявляются сохраненными; разрешается отмена закрытия при несохраненном вводе.
2. Backend прекращает принимать новые jobs, завершает короткую начатую транзакцию либо откатывает ее, сохраняет устойчивые job statuses. Долгая обработка медиа прерывается на безопасной границе; повтор обеспечивается job state.
3. Supervisor по private IPC получает `DRAINED`, закрываются HTTP keep-alive соединения, SQLite connection и worker resources; WAL/checkpoint управляется SQLite, sidecars вручную не удаляются.
4. Backend подтверждает остановку, main дожидается exit, очищает память сессии и capability, освобождает lock и завершает shell. Принудительный сигнал допускается после ограниченного graceful deadline с сохранением диагностического кода; он не называется корректным завершением записи.

`before-quit`/`window-all-closed`/`activate`, события child exit/error и macOS shutdown/sleep имеют явные обработчики; список событий и single-instance API дает [Electron app](https://www.electronjs.org/docs/latest/api/app). Гарантировать graceful handlers при Force Quit или отключении питания нельзя. Backend должен наблюдать закрытие private parent pipe/heartbeat и сам закрываться при исчезновении main; дочерние процессы не запускаются detached. Старт после сбоя не «подхватывает» процесс только по сохраненному PID: PID может быть переиспользован. Неизвестный listener не останавливается.

## 12. Ошибки и восстановление

| Ситуация | Поведение и восстановление |
| --- | --- |
| Main/renderer crash | Блокировать команды; main может предложить один контролируемый reload renderer после отзыва session. При main crash backend обнаруживает parent disconnect. Повторный запуск проверяет dirty marker/jobs, требует нового входа. |
| Backend exit / startup fail | Немедленно закрыть доступ к origin, отозвать capability, показать recovery UI. Без автоматического цикла рестартов и повторных mutations. «Повторить» запускает новый nonce/process. |
| Порт занят | Новый случайный port в пределах bounded retry; диагностический код без чужих PID/данных, чужие процессы сохраняются. |
| Каталог отсутствует / права / конфигурация повреждена | Fail closed, объяснить DE/RU, администратору предложить диагностику/проверенное восстановление. Не создавать новую production SQLite поверх проблемы. |
| Disk full / фото не записалось | SQLite mutation может быть отклонена; файловая задача остается error/pending. UI отличает сохраненную запись от несохраненного вложения. Без ложного «сохранено». |
| SQLite повреждена | Остановить бизнес-записи, сохранить поврежденный набор для диагностики, предложить восстановление из проверенной копии в staging. Не удалять WAL и не «исправлять» базу заменой на пустую. |
| Новая schema неподдерживаема старым app | Отказ от записи, показать требуемую совместимую версию. Автоматический downgrade схемы запрещен. |
| Crash во время записи / питание | SQLite восстанавливает свою транзакционную согласованность; file jobs отдельно reconcile SQLite и FS. Idempotency позволяет безопасно повторить команду с потерянным ответом. Это требует fault tests. |
| Sleep / wake / смена времени | При wake повторить identity/readiness/session checks; не использовать системное время как единственное доказательство срока/уникальности. Сохраненные бизнес-даты — Europe/Berlin, технические timestamps — UTC. |

Сообщения recovery находятся в локальных DE/RU словарях shell и не зависят от успешного запуска Next. Например: «Interner Dienst konnte nicht gestartet werden» / «Не удалось запустить внутреннюю службу» с кодом и кнопками повторения/диагностики/закрытия. Детали путей, cookies, содержимое заказов и пароли в UI errors не включаются. Diagnostic bundle администратор просматривает перед ручной передачей; автоматической отправки нет.

## 13. Подпись и распространение

Предложенный первый канал — подписанный и notarized комплект вне Mac App Store, с ручной установкой администратором в Applications. Developer ID подтверждает издателя; нотариальная проверка Apple и Gatekeeper решают свою часть доверия, но не доказывают отсутствие прикладных ошибок или выполнение GDPR. [Apple Developer ID](https://developer.apple.com/developer-id/), [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution), [Gatekeeper](https://support.apple.com/en-us/102445).

Будущий pipeline: воспроизводимый build из зафиксированных зависимостей → manifest/SBOM → arm64 native load tests → минимальные entitlements/Hardened Runtime → подпись вложенных helpers/addons и outer app → notarization → stapling ticket → проверка подписи/Gatekeeper на чистом Mac и offline запуск. Entitlements для JIT/native loading определяются точным runtime; не отключать library validation глобально без доказанной необходимости. [Electron code signing](https://www.electronjs.org/docs/latest/tutorial/code-signing).

Первые релизы не требуют autoUpdater или платного сервиса. Обновленный подписанный пакет можно доставить вне рабочего процесса студии; приложение во время работы не обязано обращаться к серверу обновлений. Подпись и проверка offline поставки остаются задачами отдельного этапа, здесь не выполнялись.

## 14. Обновления и ограничения rollback

1. Администратор проверяет источник, подпись, release manifest, минимальную macOS/arch и диапазон схемы; runtime update и DB migration — разные операции.
2. Завершает текущие изменения, блокирует новые jobs и создает согласованную зашифрованную резервную копию DB + files + manifest с проверкой возможности восстановления.
3. Приложение закрывается; меняется только app bundle. StudioData не перезаписывается и fixtures не устанавливаются.
4. Новый backend проверяет migration preconditions и свободное место. Каждый DB schema step имеет журнал/версию/checksum и атомарную SQLite транзакцию, где это допустимо. Изменение файлов выполняется устойчивыми versioned jobs, поскольку FS и DB не имеют общей транзакции.
5. Выполняются integrity/foreign-key/version checks, file reconciliation и startup readiness. До успеха обычные записи запрещены.
6. При сбое показывается recovery UI, сохраняются старый app artifact, журнал и исходный backup. Возврат бинарника разрешен только если его compatibility range принимает текущую схему.

Восстановление прежнего backup откатывает и данные, появившиеся после него; это отдельное решение администратора, а не автоматическое «обновление не получилось». Миграции после начала новой работы нельзя безопасно отменить простым возвратом `.app`. Предпочтительны совместимые expand/contract шаги; destructive migration требует отдельного плана. Проверка backup до update не доказывает успешное восстановление, если restore drill не выполнен.

## 15. Условия принятия будущей desktop реализации

| Проверка | Критерий приемки |
| --- | --- |
| Чистый Mac / скрытый development folder | Двойное нажатие в Applications, без Terminal/npm/system Node; данные не зависят от Desktop project. |
| Полностью offline | Запуск, DE/RU, вход, синтетический заказ, фото, PDF и печать без внешних запросов. Первая установка и получение обновлений тестируются отдельно. |
| Native и signed package | arm64 addon грузится в фактическом runtime, SQL/backup работают после подписания/notarization и переноса пакета. |
| Single instance / port conflict | Одно рабочее приложение/набор writer resources; чужой порт сохраняется, false READY исключен. |
| Security negative tests | Произвольный браузер/curl без capability, cross-origin, invalid session, forged IPC, redirect, subframe и недопустимый File ID отклоняются. |
| Child identity / race | Чужой HTTP listener не получает capability; kill/rebind не продолжает прежнюю сессию; нет доверия только к статусу 200 или stdout. |
| Close / Force Quit / power interruption simulation | Подтвержденная транзакция сохраняется, неподтвержденная не объявлена успешной, jobs reconcile, orphan backend отсутствует. |
| Update / incompatible schema | Совместимая миграция с сохранением DB/files; несовместимость блокирует запись; проверенный restore включает фото и документы. |
| UI/печать | Keyboard/VoiceOver, DE/RU startup errors, cancel print/save, реальный принтер, длинные документы и fonts проверены на Mac владельца. |
| Ресурсный бюджет | Измерить cold/warm startup, общий RSS процессов, idle/load CPU, размер signed arm64 bundle, PDF/image peak; пороги согласовать до выбора окончательной оболочки. |

STAGE 01 подтверждает исследование источников, локальный read-only разбор упаковочных особенностей и загрузку текущего Node-API addon в `:memory:`. **NOT VERIFIED:** Electron/Tauri runtime, `.app`, native ABI в Electron, signed/notarized package, print dialog, реальный принтер, shutdown/crash desktop shell, offline Gatekeeper, размер/RAM/скорость будущего desktop продукта. Эти ограничения не скрываются успешной сборкой текущего Next приложения.

Связанные предложения: [разделение сред](DEVELOPMENT_PRODUCTION_ARCHITECTURE.md), [архитектура данных](DATABASE_ARCHITECTURE.md), [файловое хранение](FILE_STORAGE_ARCHITECTURE.md), [контроль доступа](../04-Security/ACCESS_CONTROL_ARCHITECTURE.md), [backup/recovery](../04-Security/BACKUP_RECOVERY_ARCHITECTURE.md). Все исходные материалы источников читались 15.10.2026; будущий packaging этап повторно сверяет поддерживаемые версии и API.

Уточнение DE/RU: in-memory partition хранит только сессию; язык после входа берется из EmployeeAccount.preferred_locale. До входа/recovery используется DE или несекретная настройка ShellProfile через узкий shell API. LocalStorage Stage00 не является долговременным хранилищем для случайного desktop origin.
