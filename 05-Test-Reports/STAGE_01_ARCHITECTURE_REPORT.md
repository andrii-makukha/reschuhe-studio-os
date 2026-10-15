# STAGE 01 — Core Product & Operational Architecture

Отчет от 15 октября 2026, Europe/Berlin. Рабочий корень: `/Users/andriimakukha/Desktop/ReSchuhe-Studio-OS`. Базовый commit STAGE 00: `ff57b10`. Новые архитектурные решения имеют статус **PROPOSED / OWNER REVIEW**. Владелец еще не утвердил архитектуру.

FINAL PRODUCT: Standalone macOS Application (.app)

NO TERMINAL REQUIRED FOR DAILY USE

CURRENT IMPLEMENTATION: Architecture Planned / Desktop Packaging Not Implemented

## 1. Что изучено

Проверены существующие правила, исходники, конфигурация, зависимости/lockfile, storage init/health/paths, loopback wrapper, Host/Origin/CSP, DE/RU dictionaries/formatters, unit/browser/lifecycle tests и документация STAGE 00. Next16.4.1/React19.3.1/Node 24.19.0/TypeScript6.0.3/better-sqlite3 13.0.3/Drizzle0.45.4 сохранены. Проанализированы официальные SQLite/Node/Electron/Tauri/Apple/OWASP и немецкие/европейские нормативные источники; актуальные ссылки находятся возле выводов в документах.

После возобновления работы публичная Living Design System8785 прочитана в in-app browser; просмотрена первая сцена и содержимое DS01–DS09. Ранее web reader не открывал URL и browser показывал вход. Текущие palette/Onest/component contracts подтверждены чтением страницы, но полный интерактивный аудит сайта не проводился. Другие ReSchuhe проекты и публичный сайт не изменялись.

## 2. Что создано

Подготовлены25 новых архитектурных Markdown-документов, словарь CONTEXT,17 предложений ADR-015–031,32 будущих операционных сценария и14 Mermaid-схем с локальными SVG. Созданы воспроизводимый изолированный эксперимент и JSON его12 результатов, базовые fingerprint и фактические журналы проверок. Существующий бизнес-код не переписывался, бизнес-таблицы не создавались, .app/installer не собирались.

## 3. Какие документы подготовлены

База всех путей ниже — `03-Documentation/` внутри проекта.

| Каталог | Новые документы |
| --- | --- |
| 00-Project-Management | [ARCHITECTURE_SUMMARY_RU](../03-Documentation/00-Project-Management/ARCHITECTURE_SUMMARY_RU.md) |
| 01-System-Architecture | SYSTEM_ARCHITECTURE, DOMAIN_MODEL, DATABASE_ARCHITECTURE, DATA_DICTIONARY, FILE_STORAGE_ARCHITECTURE, INTEGRATION_BOUNDARIES, MACOS_DESKTOP_APPLICATION_ARCHITECTURE, DEVELOPMENT_PRODUCTION_ARCHITECTURE |
| 02-Business-Workflows | B2C_CUSTOMER_WORKFLOW, B2B_ORGANIZATION_WORKFLOW, ORDER_LIFECYCLE, ASSET_MANAGEMENT, EMPLOYEE_RESPONSIBILITY, SERVICE_PRICING, FINANCIAL_BOUNDARIES, DOCUMENT_MANAGEMENT, OPERATIONAL_TEST_SCENARIOS |
| 03-Design-System | OPERATIONAL_UX_ARCHITECTURE, WORKSPACE_NAVIGATION |
| 04-Security | THREAT_MODEL, ACCESS_CONTROL_ARCHITECTURE, DATA_PROTECTION_ARCHITECTURE, BACKUP_RECOVERY_ARCHITECTURE, PRIMARY_SOURCES_AND_LEGAL_REVIEW |

Полная связанная навигация — в обзоре. [Схемы с изображениями](Diagrams/architecture-diagrams.md), [manifest источников схем](Diagrams/manifest.json). Изменены также AGENTS, README, PROJECT_STATUS и единый DECISION_LOG; архивный отчет STAGE 00 сохраняется.

## 4. Основные архитектурные решения

Предложен модульный монолит: UI → проверенные команды → domain → SQLite/repository, отдельно filesystem/PDF/backup/desktop adapters. Нормализованное текущее состояние + append-only facts и снимки, без полного event sourcing. Все изменяющие команды проверяют actor/permission/payload/expectedVersion/idempotency; результат показывается только после commit. Архитектурные альтернативы, основания, преимущества, ограничения, риски и последствия отражены в [едином журнале](../03-Documentation/00-Project-Management/DECISION_LOG.md).

## 5. B2C-архитектура

Постоянный CustomerAccount/PrivateCustomer с UUID и K-номером; имена/контакты — изменяемые сведения, не ключи. Поиск дублей предлагает кандидатов, не сливает автоматически. Management merge сохраняет alias старого номера, снимки и пути. Первый и повторный заказ независимы; общая история клиента не заменяет историю физической вещи.

## 6. B2B-архитектура

CustomerAccount/Organization с ORG-номером; Locations, иерархические Units и Contacts отдельно. Parent не создает циклы и принадлежит тому же юридическому заказчику. Contact/sender/recipient/payer различаются.30и20 пар через две недели — разные заказы одной организации. Rename не меняет UUID, папки и прошлые документы. Договорные цены имеют версии.

## 7. Модель заказов

Draft имеет UUID без окончательного номера. Accept присваивает RS-year-C/B-sequence атомарно с snapshot/event/idempotency. Отмененные принятые номера не переиспользуются. OrderItem — коммерческая позиция, WorkLot — однородная рабочая часть. Lifecycle, payment и due axes раздельны. Частичная готовность/выдача сохраняет количества и историю. Cancelled не означает физически выдано: custody held/handed/returned и возврат вещи фиксируются отдельно.

## 8. Модель изделий

Asset — явно подтвержденная физическая пара, не каждый визит. Новые OrderItem/WorkLot связываются с Asset при повторе, фото/услуги остаются у своего визита. Anonymous group не создает фиктивные ID. Извлечение1из30 сохраняет1+29; split retires родителя, суммы считаются по active leaves. TreatmentProvenance наследует результат без повторного учета труда. Scope согласованной услуги наследуется через immutable lineage без увеличения quantity/цены.

## 9. Модель сотрудников

Личные локальные входы, роли Admin/Management/Reception/ProcessingEmployee и явные permissions. Admin технический, бизнес-права требуют совмещения. Assignment на партию/операцию; группа делится для нескольких работников. Partial UNIQUE и version обеспечивают одного победителя конкурентного claim. QC и self-check override — отдельная политика. Deactivate отзывает сессии, передает активные задачи и сохраняет прошлые действия.

## 10. Структура SQLite

Сохранен стек SQLite/better-sqlite3/Drizzle. В словаре59 логических сущностей с общими PK/типами/FK/индексами/уникальностью/изменением/удалением/audit. Это проект, не внедренный DDL. STRICT/CHECK/FK дополняются cross-row guards внутри BEGIN IMMEDIATE. WAL не создает нескольких одновременных писателей. Миграции имеют checksum, schema compatibility и backup gate; новые binary не создают пустую базу вместо поврежденной. Активная бизнес-БД требует connection manager вместо ограниченного closed-db health STAGE 00.

## 11. Структура файлового хранения

Client → Orders → Items → Media/Documents. Постоянные K/ORG каталоги и уникальные order/item IDs; фамилии B2C не включаются. SQLite определяет отношения, не путь. Media pending допускает неизвестный оригинал; ready требует проверенный FileVersion с MIME/bytes/hash. Оригиналы и previews различаются; новые визиты не заменяют прошлое. Draft staging и принятые immutable версии согласованы без обязательного переименования уже ready файлов. FileJob делает сбои между DB и rename повторяемыми и видимыми.

## 12. Документы

Auftragsschein/Annahmebeleg/Bearbeitungsprotokoll/Abholschein и будущая Rechnung имеют разные цели и аудитории. Frozen snapshot, generation state и issued lifecycle различаются. Renderer не пишет произвольный путь: main вызывает printToPDF узкой командой, backend/FileJob публикует байты. Issued version не перезаписывается; печать не доказывает физическую выдачу бумаги. Язык документа фиксируется отдельно. Номера счета и заказа независимы. Шаблоны/юридическое содержание еще не приняты.

## 13. Финансовые границы

E-Kasse iPad независима; интеграции, TSE, чеков и приема денег в OS нет. Внутренний PaymentRecord — сведения с внешней ссылкой, не фискальный чек. Ledger различает payment/external_refund/internal_reversal; поправка ввода не выполняет возврат. PaymentAllocation имеет одну target и origin_order; перенос аванса на invoice не создает второе поступление. Общая задолженность исключает перекрытие order/invoice; signed integer cents, рациональные ставки и versioned rounding.

## 14. Безопасность

[Threat model](../03-Documentation/04-Security/THREAT_MODEL.md) рассматривает22 риска и критерии их проверки: Mac/кража/insider, активная OS-сессия, local HTTP/IPC, CSRF/XSS, unsafe files/path/symlink, dependency/update, порча/удаление, логи, sync и backup. FileVault — слой, не RBAC/backup. Argon2id/sessions, default deny, capability процесса, exact origin/initiator, CSRF и ограниченный preload предлагаются, но не реализованы. Append-only/hash не объявлены tamper-proof против OS-admin. Реальные данные клиентов пока запрещены.

## 15. Backup & Restore

Online SQLite backup + manifest только referenced ready immutable files; quiescence/pins сохраняют согласованный набор. Шифрование, внешний носитель, отдельный ключ и decrypt/restore test различаются с простым copy/hash. Предложены RPO 4часа рабочего времени/RTO 4часа при проверенных условиях, не достигнутые гарантии. Restore идет в staging, проверяет hashes/integrity/FK/schema, применяет независимый PrivacyLedger после watermark, отзывает сессии, сохраняет старый root. Неизвестная актуальность privacy ledger блокирует обычный доступ. Операции после snapshot сверяются с фактическими выдачами/E-Kasse; не повторяются автоматически.

## 16. Локализация DE/RU

Работающая основа имеет локальные словари, Onest и Intl/Europe-Berlin/EUR; это повторно проверено. В будущей .app после входа приоритет EmployeeAccount.preferred_locale; до входа/recovery DE или несекретная настройка ShellProfile. Origin-local localStorage не является долговременной опорой при случайном порте/in-memory session. Смена UI-языка не изменяет IDs, суммы и выпущенный немецкий документ.

## 17. UX-архитектура

Customer, Organization, Order, Processing, Document, Finance, OperationsDashboard и Settings описаны через данные, действия, поиск/фильтры, права, состояния, ошибки и подтверждения. Количества, очереди и сроки видны без декоративной статистики. «Сохранено» означает подтвержденный commit; ошибка сохраняет ввод. Брендовая read-only проверка оформлена как adopt/adapt/exclude: палитра/Onest/поведенческие контракты сохраняются, маркетинговые Toss/Book/TRACE не переносятся в операционные действия.

## 18. macOS .app architecture

Цель — standalone ReSchuhe Studio OS.app в Applications: doubleclick, собственное окно, вход сотрудника, DE/RU, offline, без Terminal/npm/браузерной вкладки для ежедневной работы. Runtime и все ресурсы включены. Реализация оболочки, packaging и installed app остаются NOT IMPLEMENTED. Developer/browser режим STAGE 00 сохраняется отдельно.

## 19. Electron vs Tauri

Предварительно рекомендован Electron, сравниваются отдельный bundled Node 24arm64 и utilityProcess. Tauri с Node sidecar и Swift/WKWebView рассмотрены; PWA не удовлетворяет всей целевой форме. Текущий better-sqlite3 13.0.3 использует Node-API10 и arm64 prebuild: нельзя утверждать обязательный Electron ABI rebuild. В Node загрузка подтверждена; в Electron нет. Размер/RAM/печать/desktop performance не измерены; выбор не выдается за доказанную победу. Лицензии, SBOM и Third-Party Notices входят в будущую поставку.

## 20. Production data storage

Предложен `~/Library/Application Support/ReSchuhe Studio OS/StudioData/`, отдельно ShellProfile, cache и независимый PrivacyLedger. Production не доверяет cwd и произвольному env override, проверяет environment marker/datasetId/owner/canonical paths. Разработка остается на Desktop. Данные не переносились. Sync Desktop/сторонних сервисов не подтвержден; состояние FileVault зафиксировано историческим аудитом14.10, настройки не менялись. Несколько Mac или общая SQLite по сети не разрешены.

## 21. Application lifecycle

Single instance, явный127.0.0.1 и ограниченный bind retry, private IPC readiness после фактического bind/DB/schema checks, fail-closed child exit, parent disconnect и graceful drain. Next generator превращает PORT=0 в3000 и без HOSTNAME может выбрать0.0.0.0; эти shortcuts запрещены будущим контрактом. Standalone bootstrap adapter — отдельный feasibility gate. Close/quit/crash/sleep/unknown process/new login recovery описаны; kill чужого процесса по порту/PID не допускается. Активное malware того же OS account не объявлено решенной угрозой.

## 22. Updates & Distribution

Будущая поставка: pinned build → native tests/SBOM → Developer ID/Hardened Runtime → подпись helpers/addons/app → notarization/stapling → чистый Mac/Gatekeeper/offline проверки. На STAGE 01 аккаунты/подписи/installer не создавались. Предложено сначала управляемое ручное обновление подписанным пакетом; auto updater не реализован. App update и DB migration раздельны. Возврат старого binary допустим лишь с совместимой схемой; restore старого backup теряет более новые операции и требует сверки.

## 23. Выполненные тесты

| Проверка | Фактический результат | Доказательство / предел |
| --- | --- | --- |
| npm run verify под Node 24.19.0 | PASS, exit0 | [Полный журнал](STAGE_01_VERIFY_OUTPUT.txt) |
| TypeScript / ESLint | PASS | Без изменения конфигурации ради прохождения |
| Unit | PASS57/57,4files | Изолированные тесты существующего фундамента |
| Production Next build | PASS | Не desktop packaging |
| Chromium browser | PASS6/6 | DE/RU, storage denial, restart, external requests blocked, Host/Origin, layout/reduced motion/axe |
| Lifecycle | PASS | Два dev и два prod launch/stop, loopback/HTTP200/освобождение порта, сохранность data bytes/mtimes |
| npm audit |0 известных уязвимостей, exit0 | [Registry result](STAGE_01_DEPENDENCY_AUDIT.json), не гарантия отсутствия неизвестных уязвимостей |
| Изолированные архитектурные эксперименты | PASS12 | [JSON](STAGE_01_EXPERIMENT_RESULTS.json), [воспроизводимый script](Experiments/stage-01-experiments.mjs) |
| Mermaid CLI12.0.0 | PASS14/14 | [Журнал](STAGE_01_DIAGRAM_OUTPUT.txt), SVG локальные; общая схема, ER и файловый протокол визуально проверены в PNG; внешние private uploads не выполнялись |
| Документы / локальные ссылки | PASS25 документов,32×10 полей,27 разделов,59 сущностей,279 ссылок | [Машинный отчет](STAGE_01_DOCUMENT_CHECK.json); без проверки внешних URL |
| Основная SQLite и foundation fingerprints | Совпадают | [Начальные SHA256](STAGE_01_BASELINE.json); база не открывалась экспериментом |

Эксперименты:4реальных Node-процесса/100запросов→70уникальных принятых заказов/событий;4claims→1победитель/3конфликта; mismatch payload отклонен; счетчики года/сегмента независимы; SIGKILL до commit не сохраняет заказ/счетчик; split30→22+8→10выдано+12готово+8вработе; историческая цена и целая арифметика; перенос аванса без второго платежа; ENOTDIR и reconcile после имитированного разрыва rename/ready; online backup72orders+1file с integrity/FK/hash и isolated restore; обнаружение поврежденного заголовка; native Node-API load; неизменность main DB.

Файловый разрыв после rename моделировался, а SIGKILL проверял именно SQLite-транзакцию: это разные эксперименты. Шифрованный backup/настоящие камеры/принтер/Electron/.app не проверены.32бизнес-сценария — **NOT EXECUTED**, только будущие критерии приемки. Явный scope и ограничения находятся в JSON.

## 24. Обнаруженные проблемы

- Первоначальное предположение об обязательном Electron ABI rebuild было неверно для установленного Node-API10 driver.
- PORT0 и готовый standalone server.js не дают автоматически требуемые port/lifecycle hooks.
- Independent review нашел8 расхождений: pending media metadata, lifecycle DocumentVersion, refund/reversal, origin-order allocation, retention/deletion ledger, язык/ephemeral origin, renderer filesystem и commercial scope после split.
- Первая попытка записи документов была остановлена из-за недоступности automatic approval review при лимите учетной записи. После возобновления разрешенные записи успешно выполнены; обход ограничений не использовался.
- Первый запуск экспериментального script дошел до анализа native package и завершился ERR_PACKAGE_PATH_NOT_EXPORTED из-за попытки require.resolve внутреннего subpath. Результат того запуска не записан как PASS.

## 25. Исправленные проблемы и аудит качества

Исправлены native вывод, безопасная схема запуска и все8 архитектурных противоречий. Nullable pending metadata имеют ready guards; snapshot/generation/issued различаются; ledger имеет3kind и origin_order; RecordRetention/DeletionRun/PrivacyLedger определяют watermark/replay; Employee locale не зависит от partition; PDF boundaries и lineage scope согласованы. Повторный targeted review подтвердил решения; три оставшихся старых формулировки удалены на месте. Эксперимент теперь читает разрешенный package.json и вычисляет внутренний путь на диске; полный повтор дал PASS12. Основной package/lock/source не менялись.

| № | Обязательное направление аудита | Итог и опора |
| --- | --- | --- |
|1|B2C/B2B|Единыйaccount, разныеsubtype и workflows|
|2|Постоянные ID|UUID + неизменные K/ORG/AS и display numbers|
|3|Повторные заказы|Новый Order, та же карточка|
|4|История изделий|Asset + отдельные визиты/фото|
|5|Групповые партии|Leaf WorkLot и conservation; эксперимент|
|6|Сотрудники|Персональный actor и deactivation history|
|7|Конкуренция|DB claim/CAS;4-process experiment|
|8|Статусы|Lifecycle/payment/due/custody отдельно|
|9|Финансы|Точные cents, allocations/origin и коррекции|
|10|E-Kasse|Независимость, нет API/TSE в OS|
|11|SQLite|Типы/FK/index/guards/migrations/health|
|12|Файлы|Private immutable metadata/jobs/reconcile|
|13|Безопасность|22threats + permissions/HTTP/IPC|
|14|Backup/Restore|Online manifest/keys/privacy ledger; ограниченный эксперимент|
|15|DE/RU|Foundation PASS, future employee preference contract|
|16|UX|8workspace contracts и states|
|17|macOS.app|Standalone contract, lifecycle, NOT IMPLEMENTED|
|18|Electron/Tauri|Альтернативы и обязательный future feasibility gate|
|19|Production storage|Application Support, guards, данные не переносились|
|20|Updates|Signed package/schema compatibility, no automatic down|
|21|Dev/Prod|Раздельные roots/markers/runtime|
|22|Future portal|Allowlist projection, без прямой SQLite/внутренних заметок|
|23|Имена файлов|25 новых документов с указанными именами|
|24|Нет второго источника решений|DECISION_LOG единый; отчет/summary ссылаются на контракты|
|25|Диаграммы/текст|14 локальных схем, parser/render PASS; ER nullable/pending пояснены|

Это завершение аудита архитектурного пакета, не производственная приемка этих функций.

## 26. Нерешенные вопросы

Owner review: модель групп/маркировки/merge, обязательные данные и полномочия контактов, выдача при долге/pending документе, self-QC и роли, реальные услуги/цены/налоги, шаблоны/язык документов, сроки и правила correction, macOS account/backup devices/keys/RPO/RTO/retention, Electron feasibility и ресурсный бюджет. Отдельно Steuerberater/Rechtsanwalt: tax profile, invoice/e-invoice/GoBD и точная классификация сроков/документов. Нормы8/10/6лет не применены ко всем данным автоматически.

NOT VERIFIED: реальная .app, Electron/Tauri load, size/RAM, signing/notarization/Gatekeeper, native print и физический принтер, production data encryption policy, encrypted external restore drill, Safari/VoiceOver/физический trackpad, настоящий рабочий Mac и полный юридический допуск. Никаких гарантий или фиктивных бизнес-метрик не добавлено.

## 27. Рекомендации следующего этапа

Сначала владелец рассматривает [короткий обзор](../03-Documentation/00-Project-Management/ARCHITECTURE_SUMMARY_RU.md), ADR и32 сценария. После отдельного задания разумно провести ограниченный desktop feasibility: explicit loopback/readiness/single-instance/shutdown, Nodehelper vs utilityProcess, native addon/Onest/static assets и измерения. Затем согласовать минимальный последовательный scope бизнес-модулей и миграций с тестами. Это рекомендация, а не начало следующего этапа.

Работа STAGE 01 остановлена на архитектуре и отчете. Архитектура не утверждена агентом; STAGE 02 не начат. Реальные данные не разрешены.

**STAGE 01 — READY FOR OWNER REVIEW**
