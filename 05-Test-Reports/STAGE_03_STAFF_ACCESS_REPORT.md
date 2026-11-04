# STAGE03 — Staff Access Foundation

4 ноября 2026 · ReSchuhe Studio OS · macOS arm64 · Node24.19.0.

**STAGE 03 — READY FOR OWNER REVIEW. Первый администратор — EXPECTS LOCAL SETUP.**

## Результат и исходная точка

Реализован единый путь локальная настройка→вход→серверная проверка полномочий→существующий AppShell/DEMO→выход/отзыв. Индивидуальные сотрудники, роли и профиль сохраняются в SQLite. Настоящие клиенты, заказы, обработка, счета, почта и финансы не реализуются этим этапом. Продуктовая приемка владельца не отмечена как APPROVED.

Исходная точка общего review — `acc8657`, Stage02. Перед Stage03 все четыре замечания исправлены, проверены и закреплены отдельным `61ef3b7`: возврат B2C/B2B, resize-navigation, формы количества DE/RU, minimatch11.0.1 security override. В той точке полныйverify68unit/19Chromium/audit0, данные сохранены. [Отдельный отчет](STAGE_02_REVIEW_FIX_REPORT.md). До новых изменений рабочее дерево было чистым; чужих изменений не перезаписано.

Основной проект: `~/Desktop/ReSchuhe-Studio-OS`, приложение `01-Application/`. Другие репозитории, synced sources, публичный сайт и Sites не менялись. Git remote/push/publication отсутствуют.

## Реализованный фундамент

| Слой | Реализация |
| --- | --- |
| Контракт | Общие типы ролей/permissions/DTO/errors без серверных зависимостей. |
| UI | Один AppShell, вход DE/RU, setup/expired/denied/unavailable, текущий сотрудник, выход, собственный профиль/язык/пароль, staff settings. |
| HTTP | Закрытый каталог GET/POST; allowlist payload, точный Host/Origin, CSRF,16KiB actual-body budget, no-store, безопасные коды ошибок. |
| Доступ | Единый server-only сервис; проверки текущей сессии/активности/роли/версии в каждой защищенной операции; отдельные guards страниц. |
| Пароли | argon2@0.45.2 MIT, native Node24/macOS arm64; Argon2id 64 MiB,t3,p1,16-byte random salt,32-byte output. Без plaintext/обратимого шифрования/быстрого password digest. |
| Сессии | Random256-bit opaque token только HttpOnly cookie, digest вSQLite, dataset/runtime/auth-version binding, отзыв и idle/absolute expiry. |
| Конкуренция | Short BEGIN IMMEDIATE, Argon вне write-транзакции, повторная проверка после hash, CAS, idempotency и audit atomicity. |
| Хранилище | Schema1/checksum,10 таблиц, FK/WAL/FULL/busy5s, private paths/files, test/development marker и readonly WAL health. |

Технический Admin управляет доступом; Management получает бизнес-разделы; Reception — клиенты/организации/заказы/документы/коммуникация; ProcessingEmployee — обработка. Обзор и свой профиль общие. Роли сочетаются явно. Наличие permission не активирует planned-бизнес-функции. Полная route/permission/API матрица: [руководство реализации](../03-Documentation/04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md).

Администратор создает индивидуальную учетную запись и задает временный пароль локально. Сотрудник обязан сменить его перед обычной работой. Изменение сотрудника требует недавнего подтверждения личности и актуальной версии. Деактивация/смена ролей отзывает все сессии и сохраняетID/историю. Последний готовый Admin защищен в транзакции, включая конкурентные запросы.

DEMO остается synthetic/read-only для бизнеса. Очистка и ключ WorkspaceProvider привязаны к contextId сессии. Между вкладками только сигналы, без employee/token/password. Запоздалые ответы не возвращают старую личность, прежнюю locale/version или удаленную cookie нового входа. Перед BFCache snapshot интерфейс очищается; после возврата проверяется сервером. Подтвержденный личный язык не перезаписывает гостевое языковое предпочтение браузера.

## SQLite и фактическое изменение development

Созданы только необходимые auth-таблицы: employee_accounts,password_credentials,employee_roles,employee_sessions,access_rate_buckets,access_hash_leases,access_security_events,access_commands; плюс application_metadata/schema_migrations.59 будущих сущностей не создавались.

Сначала schema/backup/concurrency проверены на физических временных базах. Основные 3 исходных файла до миграции совпали с известным baseline SHA/mtime. Затем явная `staff:prepare`:

1. Согласованный online SQLite backup с учетом WAL.
2. Собственный portable snapshot, checksum, изолированное восстановление, integrity/FK.
3. Development marker с datasetUUID.
4. Транзакционная миграция версии 1 без DROP/reset/seed.

Readback: **schema 1,integrity ok,FK 0,10 таблиц,accounts 0,sessions 0,bootstrap 0**. В основной набор не копировались тестовые сотрудники. Сохранились байты и nanosecond mtimes исходных файлов вне Database; новых клиентских файлов нет. SQLite изменился ожидаемо из-за схемы; добавлены marker и приватная backup-пара. SQLite может создавать пустой WAL и обновлять SHM-coordination: это служебные артефакты, отдельно исключенные из сравнения mtimes. Основная база, клиентские файлы и непустой WAL проверяются строго. Одинаковый старый DB hash после разрешенной миграции не требовался.

Доказательства: [baseline](STAGE_03_DATA_BASELINE.json), [migration readback](STAGE_03_DATA_MIGRATION_RESULT.json). Backup/manifest внутри исключенного `02-Studio-Data/Backups/`, не вGit. Копия на этом же Mac не является disaster recovery.

## Пароли, cookie и development-политики

Новые пароли 15–128Unicode-символов без trim/normalization, с ограничениями размера/валидногоUnicode; вставка и менеджеры паролей поддерживаются. Отвергаются очевидно слабые фразы, одни пробелы и повтор одного символа. Нет внешней проверки по утечкам. Неверный/неизвестный/неактивный сотрудник получает одинаковое внешнее сообщение; используется dummy Argon path и ограничения попыток.

Native benchmark нескольких серий: создание 86–103ms,проверка 87–98ms. Последняя обезличенная серия: [PASSWORD_BENCHMARK](STAGE_03_PASSWORD_BENCHMARK.json). Это стоимость конкретной native-операции на этом Mac, не гарантия HTTP latency.

**DEVELOPMENT DEFAULT / OWNER REVIEW:** idle15 минут,absolute8 часов,recent password5 минут,8account attempts/5 min,global60credential attempts/min,2durable hash leases. Polling не продлевает idle. После фактического server restart старый runtime epoch закрывает прежние сессии. Техническое хранение 90 дней audit/30 дней replay/7 дней expired-revoked sessions; очистка при credential-операциях, не GET. Это не утвержденный производственный retention.

Cookie: HttpOnly/Secure/SameSite=Strict/Path=/, host-only. **Фактическое сохранение/передача Secure на HTTP127 проверены вChromium иWebKit**. Скрипт не отключает защиту браузера. Такое локальное поведение не переносится автоматически на LAN/HTTPS/.app; cookies не изолированы портом. CSRF-токен отдельный, не credential для входа. NextRequest внутренне нормализует 127 вlocalhost; rawHost остается строго 127:bound-port.

## Проверки и устраненные интеграционные дефекты

Полный `fnm exec --using=24.19.0 npm run verify` завершился кодом 0 на окончательных исходниках.

| Проверка | Фактический результат |
| --- | --- |
| Next typegen + TypeScript strict | PASS |
| ESLint | PASS,0 warnings |
| Vitest | PASS,128 проверок |
| Workspace/Git/ignore/no remote | PASS |
| Production build | PASS,динамические защищенные страницы; без seed/migration |
| Chromium | PASS,41/41,0 skipped/flaky |
| WebKit | PASS,41/41,0 skipped/flaky |
| Dev/start lifecycle | PASS,4 запуска/остановки; loopback; постоянные файлы/непустой WAL сохранены |
| Secure cookies | PASS,реальный HTTP127 roundtrip Chromium+WebKit,невидимость document.cookie |
| Actual server restart | PASS,старый token непригоден; аккаунт/locale сохраняются |
| Missing/corrupt DB | PASS,реальные HTTP и DE/RU UI в обоих движках; нет новой/исправленной DB |
| Dependency audit | PASS,0 известных уязвимостей |
| Owner hidden bootstrap безTTY | PASS,отказ 2 без секрета/создания аккаунта |
| Первый постоянный администратор | EXPECTS LOCAL SETUP |
| Ручной Safari/VoiceOver/browser zoom | NOT VERIFIED |
| Реальные клиентские данные/production/.app/SSD | NOT IMPLEMENTED / NOT AUTHORIZED |

Общий browser gate:19 foundation+22 access в каждом движке. Наборы физически раздельны, настоящие лимиты не изменены. Дополнительно выполнены WebKit workspace×3=39/39 и history pair×3=6/6 для найденных регрессий. Проверки выполнялись без retries, скрывающих ошибку.

Одна UI-проверка reauth сначала возвращает явно синтетический код REAUTHENTICATION_REQUIRED, затем выполняет настоящую reauthentication и ту же реальную команду; серверная пяти-минутная граница проверена отдельно с управляемым временем на настоящем SQLite. History handler regression управляемо вызывает pagehide/pageshow и проверяет настоящий GET session. Реальные SPA Back и межвкладочные переходы проверены отдельно. Фактическое восстановление native BFCache в полной навигации WebKit не подтверждено: диагностический браузер перезагружал документ.

Доказательства: [полный журнал](STAGE_03_VERIFY_OUTPUT.txt), [обезличенная сводка](STAGE_03_VERIFICATION_SUMMARY.json), [dependency audit](STAGE_03_DEPENDENCY_AUDIT.json), [состояние данных после проверок](STAGE_03_DATA_FINAL_CHECK.json).

Первый общий прогон помог найти и закрыть дополнительные ошибки:

- Promise-результаты синхронных на вид сервисных методов требуют await вHTTP; иначе успешный DTO/ошибка сериализовались неправильно.
- Поздний неавторизованный GET не должен удалять cookie уже выполненного нового входа.
- После долгой проверки повторной команды требуется свежая проверка прав/сессии.
- Старый activity/reauth/refresh ответ не может понизить version/locale текущего профиля; старый 401 не очищает новый аккаунт.
- WebKit не фокусирует mouse-click trigger какChromium: Dialog запоминает реальный opener и возвращает фокус после close/DE-RU.
- Отмененная Next RSC-prefetch при быстрых переходах давала ошибкиWebKit; защищенные Link теперь загружаются после явного перехода. Исходные assertions errors=[]/external=[] сохранены, security headers не ослаблялись.
- На pagehide рабочий DOM удаляется синхронно; volatile RAM сохраняется только на время проверки той же сессии. Logout/switch/null/error уничтожают его. Найденная потеря состояния обработчиками истории проверена RED3/3→GREEN3/3; исходная редкая SPA Back/search ошибка отдельно до фикса не воспроизвелась и не объявляется доказанно той же причиной.
- Одновременный crossfade текста и фона DEMO-кнопки давал промежуточный контраст 2.92–3.28:1. Теперь меняются вместе, анимируется только граница; конечная палитра сохранена.
- Browser suites потребляли один общий real rate budget слишком быстро. Foundation/access каждого браузера теперь имеют отдельную физическую testDB; лимиты приложения не увеличивались, bypass-флагов нет.

Секреты синтетических тестов создаются случайно в памяти и временном 0600 файле под игнорируемым test-root, удаляются вместе с ним. Они не становятся preview-аккаунтами. Traces/storageState не сохраняются; screenshot выполняется до ввода или после очистки/закрытия секретной формы.

## Визуальная проверка и ограничения

После общего verify дополнительно повторены TypeScript и access-lifecycle с детерминированными снимками (finite animations завершены при capture): PASS.

Выполнен визуальный осмотр сохраненных DE/RU login/staff/denied/unavailable снимков: читаемые контролы, согласованная прежняя палитра/Onest, без перекрытий и видимых секретов. Экран отказа упрощен до одного сообщения и кнопки возврата. Старые Stage02 evidence сохранены byte-for-byte; новые regression captures имеют Stage03/browser-specific имена.

Тесты не заменяют ручную приемку Safari, VoiceOver и полный WCAG-аудит. CSS text200% проверяется отдельно от browser zoom; фактический browser zoom пока NOT VERIFIED. Утверждение владельца — отдельное действие.

Нет допуска к реальным данным, прикладного шифрования, независимого зашифрованного backup/GUI restore, password recovery, desktop process capability, `.app`, SSD migration, cloud auth, SMTP, POS, multi-Mac и бизнес-backend. Эти границы не скрываются за статусом Owner Review.

## Первый вход и завершение

**EXPECTS LOCAL SETUP.** Неинтерактивный bootstrap реально завершился кодом 2 INTERACTIVE_INPUT_REQUIRED и не создал пароль/аккаунт. Атомарность/повтор/две конкурентные bootstrap-попытки проверены на синтетическом root. Постоянный секрет владельца должен быть введен им локально скрыто:

```sh
cd "/Users/andriimakukha/Desktop/ReSchuhe-Studio-OS/01-Application"
fnm exec --using=24.19.0 npm run staff:bootstrap
fnm exec --using=24.19.0 npm run dev
```

Для первого владельца явно выбрать профиль owner(Admin+Management). Затем [открыть вход](http://127.0.0.1:4317/login), войти и создать сотрудников в настройках. `staff:prepare` уже выполнен, для ежедневного запуска не нужен. Нет заводского пароля или способа захватитьAdmin из браузера.

Архитектура и параметры закреплены в [едином DECISION_LOG](../03-Documentation/00-Project-Management/DECISION_LOG.md), [руководстве](../03-Documentation/04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md), десяти адресных архитектурных документах, [README](../README.md) и [PROJECT_STATUS](../PROJECT_STATUS.md).

Локальный preview оставлен на [127.0.0.1:4317/login](http://127.0.0.1:4317/login), в in-app browser визуально подтвержден русский setup state без публичной регистрации. После скрытого ввода владельцем нажать «Проверить настройку»/обновить экран; второй сервер запускать не нужно. Тестовые порты освобождены.

После отчета остановиться. Следующий этап, реальные заказы, счета/почта, SSD и `.app` не начинаются автоматически. Публикация/push не выполнялись.

## Снимки и проверяемый состав изменений

[Вход RU](stage-03-login-ru-chromium.png) · [Сотрудники RU](stage-03-staff-ru-webkit.png) · [Отказ RU](stage-03-denied-ru-webkit.png) · [Недоступная база RU](stage-03-storage-missing-webkit-ru.png) · [Поврежденная база RU](stage-03-storage-corrupt-webkit-ru.png).

[SHA256 manifest всех снимков](STAGE_03_SCREENSHOT_MANIFEST.json). Снимки показывают синтетические тестовые аккаунты; в основном development-наборе их нет.

### Код, конфигурация и тесты

- `01-Application/package-lock.json`
- `01-Application/package.json`
- `01-Application/playwright.config.ts`
- `01-Application/scripts/bootstrap-staff-administrator.ts`
- `01-Application/scripts/check-access-lifecycle.ts`
- `01-Application/scripts/check-loopback-cookies.mjs`
- `01-Application/scripts/check-server-lifecycle.mjs`
- `01-Application/scripts/local-server.mjs`
- `01-Application/scripts/prepare-staff-access.ts`
- `01-Application/scripts/run-browser-tests.ts`
- `01-Application/src/app/[workspace]/[record]/page.tsx`
- `01-Application/src/app/[workspace]/page.tsx`
- `01-Application/src/app/access-denied/page.tsx`
- `01-Application/src/app/api/staff-access/[operation]/route.ts`
- `01-Application/src/app/globals.css`
- `01-Application/src/app/layout.tsx`
- `01-Application/src/app/login/page.tsx`
- `01-Application/src/components/application-shell.tsx`
- `01-Application/src/components/language-switcher.tsx`
- `01-Application/src/components/ui/controls.tsx`
- `01-Application/src/localization/dictionaries/german.ts`
- `01-Application/src/localization/dictionaries/russian.ts`
- `01-Application/src/localization/locale-preference.ts`
- `01-Application/src/localization/localization-provider.tsx`
- `01-Application/src/proxy.ts`
- `01-Application/src/server/config/data-environment.ts`
- `01-Application/src/server/database/access-backup.ts`
- `01-Application/src/server/database/access-database.ts`
- `01-Application/src/server/database/access-migrations.ts`
- `01-Application/src/server/database/database-health.ts`
- `01-Application/src/server/staff-access-http/access-runtime.ts`
- `01-Application/src/server/staff-access-http/page-access.ts`
- `01-Application/src/server/staff-access-http/request-guards.ts`
- `01-Application/src/server/staff-access/access-error.ts`
- `01-Application/src/server/staff-access/dummy-password-hash.ts`
- `01-Application/src/server/staff-access/password-hashing.ts`
- `01-Application/src/server/staff-access/schema.ts`
- `01-Application/src/server/staff-access/staff-access-service.ts`
- `01-Application/src/staff-access/access-contract.ts`
- `01-Application/src/staff-access/access-errors.ts`
- `01-Application/src/staff-access/access-labels.ts`
- `01-Application/src/staff-access/access-provider.tsx`
- `01-Application/src/staff-access/access-screen.tsx`
- `01-Application/src/staff-access/password-input.tsx`
- `01-Application/src/staff-access/staff-settings.tsx`
- `01-Application/src/workspaces/customer-workspace.tsx`
- `01-Application/src/workspaces/order-presentations.tsx`
- `01-Application/src/workspaces/workspace-screen.tsx`
- `01-Application/tests/browser/access-cookie-race.spec.ts`
- `01-Application/tests/browser/access-http.spec.ts`
- `01-Application/tests/browser/foundation.spec.ts`
- `01-Application/tests/browser/staff-access.spec.ts`
- `01-Application/tests/browser/workspace.spec.ts`
- `01-Application/tests/support/access-browser.ts`
- `01-Application/tests/support/access-test-root.ts`
- `01-Application/tests/unit/access-request.test.ts`
- `01-Application/tests/unit/access-storage.test.ts`
- `01-Application/tests/unit/localization.test.ts`
- `01-Application/tests/unit/staff-access.test.ts`

### Архитектура и постоянные правила

- `03-Documentation/00-Project-Management/DECISION_LOG.md`
- `03-Documentation/00-Project-Management/IMPLEMENTATION_PROGRESS.md`
- `03-Documentation/01-System-Architecture/APPLICATION_STRUCTURE.md`
- `03-Documentation/01-System-Architecture/DATABASE_ARCHITECTURE.md`
- `03-Documentation/01-System-Architecture/DATA_STORAGE_FOUNDATION.md`
- `03-Documentation/01-System-Architecture/DEVELOPMENT_PRODUCTION_ARCHITECTURE.md`
- `03-Documentation/01-System-Architecture/SYSTEM_ARCHITECTURE.md`
- `03-Documentation/02-Business-Workflows/EMPLOYEE_RESPONSIBILITY.md`
- `03-Documentation/03-Design-System/LOCALIZATION_ARCHITECTURE.md`
- `03-Documentation/03-Design-System/STUDIO_OS_UI_IMPLEMENTATION.md`
- `03-Documentation/04-Security/ACCESS_CONTROL_ARCHITECTURE.md`
- `03-Documentation/04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md`
- `03-Documentation/04-Security/THREAT_MODEL.md`

### Отчеты и evidence

- `05-Test-Reports/STAGE_03_DATA_BASELINE.json`
- `05-Test-Reports/STAGE_03_DATA_FINAL_CHECK.json`
- `05-Test-Reports/STAGE_03_DATA_MIGRATION_RESULT.json`
- `05-Test-Reports/STAGE_03_DEPENDENCY_AUDIT.json`
- `05-Test-Reports/STAGE_03_DEPENDENCY_INSTALL.txt`
- `05-Test-Reports/STAGE_03_PASSWORD_BENCHMARK.json`
- `05-Test-Reports/STAGE_03_SCREENSHOT_MANIFEST.json`
- `05-Test-Reports/STAGE_03_STAFF_ACCESS_REPORT.md`
- `05-Test-Reports/STAGE_03_VERIFICATION_SUMMARY.json`
- `05-Test-Reports/STAGE_03_VERIFY_OUTPUT.txt`
- `05-Test-Reports/stage-03-denied-chromium.png`
- `05-Test-Reports/stage-03-denied-ru-chromium.png`
- `05-Test-Reports/stage-03-denied-ru-webkit.png`
- `05-Test-Reports/stage-03-denied-webkit.png`
- `05-Test-Reports/stage-03-login-chromium.png`
- `05-Test-Reports/stage-03-login-ru-chromium.png`
- `05-Test-Reports/stage-03-login-ru-webkit.png`
- `05-Test-Reports/stage-03-login-text200-chromium.png`
- `05-Test-Reports/stage-03-login-text200-webkit.png`
- `05-Test-Reports/stage-03-login-webkit.png`
- `05-Test-Reports/stage-03-regression-chromium-desktop-de.png`
- `05-Test-Reports/stage-03-regression-chromium-desktop-ru.png`
- `05-Test-Reports/stage-03-regression-chromium-draft-ru.png`
- `05-Test-Reports/stage-03-regression-chromium-error-de.png`
- `05-Test-Reports/stage-03-regression-chromium-mobile-de.png`
- `05-Test-Reports/stage-03-regression-chromium-mobile-ru.png`
- `05-Test-Reports/stage-03-regression-chromium-processing-de.png`
- `05-Test-Reports/stage-03-regression-chromium-processing-ru.png`
- `05-Test-Reports/stage-03-regression-webkit-desktop-de.png`
- `05-Test-Reports/stage-03-regression-webkit-desktop-ru.png`
- `05-Test-Reports/stage-03-regression-webkit-draft-ru.png`
- `05-Test-Reports/stage-03-regression-webkit-error-de.png`
- `05-Test-Reports/stage-03-regression-webkit-mobile-de.png`
- `05-Test-Reports/stage-03-regression-webkit-mobile-ru.png`
- `05-Test-Reports/stage-03-regression-webkit-processing-de.png`
- `05-Test-Reports/stage-03-regression-webkit-processing-ru.png`
- `05-Test-Reports/stage-03-staff-chromium.png`
- `05-Test-Reports/stage-03-staff-ru-chromium.png`
- `05-Test-Reports/stage-03-staff-ru-webkit.png`
- `05-Test-Reports/stage-03-staff-webkit.png`
- `05-Test-Reports/stage-03-storage-corrupt-chromium-de.png`
- `05-Test-Reports/stage-03-storage-corrupt-chromium-ru.png`
- `05-Test-Reports/stage-03-storage-corrupt-webkit-de.png`
- `05-Test-Reports/stage-03-storage-corrupt-webkit-ru.png`
- `05-Test-Reports/stage-03-storage-missing-chromium-de.png`
- `05-Test-Reports/stage-03-storage-missing-chromium-ru.png`
- `05-Test-Reports/stage-03-storage-missing-webkit-de.png`
- `05-Test-Reports/stage-03-storage-missing-webkit-ru.png`

Корневые файлы: `AGENTS.md`, `README.md`, `PROJECT_STATUS.md`. Git-исключения сохранены; `02-Studio-Data/`, backup, test roots, credentials, browser profiles, `.env`, node_modules и сборка не включены.
