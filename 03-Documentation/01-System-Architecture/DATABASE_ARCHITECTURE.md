# SQLite и транзакции

> Текущая schema4:35таблиц, дополнение Stage06 в конце и [руководство услуг/условий](../02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md). Предложения Stage01 и датированные результаты Stage03–05 ниже сохраняют исторические границы.

## Реализация Stage03 — 04.11.2026

Реализован только минимальный staff-контур SQLite:10 таблиц схемы1, FK/STRICT/CHECK, checksum миграции, dataset metadata, BEGIN IMMEDIATE и guarded readonly/writable соединения. Health маркированного набора читает активный WAL без лимита16MiB. Явная подготовка выполняет online backup и изолированное integrity/FK/hash-восстановление до marker/migration. Бизнес-схема ниже остается PROPOSED; наличие миграции в коде не подтверждает ее выполнение в основном development-корне.

[Полное руководство по доступу сотрудников](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md). Итоговые проверки и факт настройки рабочего набора фиксируются отдельно; этот раздел не объявляет production readiness.


Дата: 2026-10-15. **STAGE 01 — PROPOSED / OWNER REVIEW.** Это проект архитектуры, не реализованная бизнес-функция.

## Слой хранения

Сохранить SQLite / better-sqlite3 / Drizzle. Локальный несинхронизируемый диск, не SMB/Dropbox/iCloud. На каждом соединении foreign_keys=ON; WAL, synchronous=FULL и bounded busy timeout централизованно. WAL сохраняет ограничение единственного писателя. [SQLite transactions](https://www.sqlite.org/lang_transaction.html) и [WAL](https://www.sqlite.org/wal.html), проверено15.10.2026.

Предлагаются STRICT-таблицы, CHECK для enum/quantity/денег; UUID TEXT PK, UTC timestamp INTEGER milliseconds, календарная дата TEXT ISO, деньги INTEGER cents. JSON — только валидированные неизменяемые snapshots с schemaVersion, не замена отношений. [STRICT](https://www.sqlite.org/stricttables.html), [FK](https://www.sqlite.org/foreignkeys.html). ORM не заменяет SQL-ограничения и транзакционные тесты.

Суммы партий/распределений платежей, отсутствие циклов Unit, согласованность вложенных FK проверяются командной службой внутри BEGIN IMMEDIATE. SQLite CHECK не обращается к другим строкам. Другие модули не имеют прямой записи. Для сложных cross-row инвариантов нужны сервисные guards и интеграционные тесты, а не обещание гарантии от Drizzle.

## Нумерация

Draft имеет UUID и order_number=NULL. Accept одной транзакцией проверяет комплектность, повышает счетчик `(order, Berlin calendar year, C|B)`, записывает `RS-2026-C-0001`, снимок, OrderAccepted и FileJobs. Полный номер UNIQUE; ширина4 минимальна и после9999 расширяется. Отмена сохраняет номер. Rollback не создает принятого заказа и опубликованного номера; предварительный номер UI не показывает. Аномалия системных часов требует проверки руководителем.

Счетчики K/ORG/Asset отдельные, глобальные без обнуления по году. Счет и заказ имеют отдельные UUID/последовательности. Invoice numbering не реализуется вместе с Order numbering автоматически.

## Повтор и конкуренция

IdempotencyRecord UNIQUE(actor_id, operation, command_id), canonical payload hash и result сохраняются в той же транзакции. Повтор возвращает исходный ответ; другой payload —409 conflict. Значимые номерные/финансовые ключи сохраняются вместе с историей. Ключ хранится клиентом до достоверного ответа. MAX(number)+1, счетчик в браузере и disabled button недостаточны.

Обновление `WHERE id=? AND version=?`, проверка affected rows. Partial UNIQUE active Assignment `(work_lot_id, operation_key)`; ActiveAssetVisit с asset_id PK защищает от двух открытых визитов. Split/claim/QC/handover повторно читают актуальные партии под write lock. Busy — ограниченный retry всей идемпотентной команды с jitter. FULL/IOERR — rollback, никакого подтверждения сохранения. Долгие PDF/фото не держат lock.

Запросы параметризованы, сортировка по allowlist. Пагинация `(date,id)`. Нормализованные email/телефон индексированы, но не UNIQUE: семья или клуб могут использовать общие контакты. Поиск кандидатов не сливает карточки.

## Миграции и здоровье

SchemaMigration содержит номер, checksum, версию приложения и время; ApplicationMetadata — dataset UUID, environment, schema version. user_version — быстрый указатель, не единственный журнал. Startup проверяет min/maxReadableSchema до записи. Более новая схема блокирует работу; не создает новую пустую базу. Миграция — после проверенного backup и до входа сотрудников. Автоматических down migrations нет; возврат старого binary допускается только при совместимой схеме.

Active health использует connection manager: startup quick_check, integrity_check по расписанию вне пика, foreign_key_check после migration/restore. Stage00 health закрытой БД16MiB не пригоден для активной бизнес-базы. WAL/shm не удалять вручную. Backup через online API и проверку копии: [официальный SQLite backup](https://www.sqlite.org/backup.html), проверено15.10.2026.

Полная бизнес-схема не внедрена. Изолированный SQL-эксперимент доказывает отдельные механизмы, не готовность всей модели.

[Обзор](../00-Project-Management/ARCHITECTURE_SUMMARY_RU.md) · [Решения](../00-Project-Management/DECISION_LOG.md).

## ER-диаграмма основных связей

```mermaid
erDiagram
  CustomerAccount ||--o| PrivateCustomer : privateDetails
  CustomerAccount ||--o| Organization : organizationDetails
  CustomerAccount ||--o{ Order : legalCustomer
  CustomerAccount ||--o{ Order : payer
  Organization ||--o{ OrganizationalUnit : owns
  Organization ||--o{ Location : operates
  CustomerAccount ||--o{ Contact : contacts
  Order ||--o{ OrderRevision : freezes
  Order ||--o{ OrderItem : contains
  OrderRevision ||--o{ OrderServiceSnapshot : agrees
  OrderItem ||--o{ WorkLot : partitions
  Asset o|--o{ WorkLot : identifies
  WorkLot ||--o{ Assignment : assigns
  EmployeeAccount ||--o{ Assignment : responsible
  WorkLot ||--o{ ServiceTreatment : processed
  OrderServiceSnapshot ||--o{ ServiceTreatment : fulfills
  WorkLot ||--o{ TreatmentProvenance : inherits
  ServiceTreatment ||--o{ TreatmentProvenance : source
  OrderItem ||--o{ Media : evidence
  FileVersion o|--o{ Media : originalFile
  Order ||--o{ Handover : transferred
  Handover ||--|{ HandoverLine : includes
  WorkLot ||--o| HandoverLine : finalTransfer
```

Для accepted заказа обязательны позиции и рабочие партии; Draft может еще не иметь строк, поэтому на ER указано0..N. У CustomerAccount ровно один соответствующий subtype, хотя каждая отдельная связь допускает0..1. Media pending может не иметь FileVersion; ready требует ее. WorkLot без Asset допустим для анонимной партии. Ограничения условной обязательности задаются guards, подробно перечисленными в словаре.

## Stage04 — фактическое расширение SQLite (04.11.2026)

Добавлены восемь таблиц: `customer_accounts`, `private_customers`, `organizations`, `organization_contacts`, `organization_units`, `customer_sequences`, `customer_commands`, `customer_events`. Общая текущая схема2 содержит18 таблиц; заказов, денег, файловых задач и остальных предложенных сущностей в ней нет. Текущий адрес — nullable-колонки аккаунта; отдельная физическая Address/BillingProfile не создана.

Замороженная миграция1 и ее checksum не меняются. Общая цепочка в `application-migrations.ts` выполняет0→1→2 или1→2. Для снятия прежнего CHECK(schema_version=1) заменяется только metadata-singleton внутри транзакции с проверкой dataset/environment/bootstrap/created_at. Staff-таблицы и их строки сохраняются. Runtime требует2; явные backup/upgrade могут читать проверенную1. Неизвестные версии, ledger checksum и неожиданный набор SQL-объектов вызывают отказ.

Deferred subtype FK и explicit non-NULL CHECK требуют ровно одну соответствующую B2C/B2B строку на COMMIT. UUID/kind/номер/child organization неизменяемы. Composite FK ограничивают parent/unit/primary одним владельцем; триггеры защищают циклы, active primary и область события. В сервисе каждая запись идет через BEGIN IMMEDIATE и существующий auth guard на том же соединении. Каждый child write повышает aggregate version и собственную child version; CAS и replay проверяются сервером.

K/ORG выдаются отдельными постоянными `customer_sequences` в той же транзакции с карточкой, событием и receipt. Customer ledger/history не используют auth TTL. Replay365 дней, затем COMMAND_EXPIRED при сохраненном минимальном tombstone; полные формы/исторические DTO не сохраняются в receipt. PATCH хранит presence переданных полей: omitted сохраняется, NULL очищает.

Основное обновление подтверждено [STAGE_04_UPGRADE.json](../../05-Test-Reports/STAGE_04_UPGRADE.json): schema1→2, существующий bootstrap1 и staff rows сохранены, повтор existing, integrity ok, FK0, клиентов0. Это не разрешение настоящих клиентских данных и не полный финальный verify. Полный контракт: [реализация Stage04](../02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md).


## Stage05 — фактическая schema3 (04.11.2026)

Добавлены8таблиц Orders/Assets, всего26, без перестройки прежних18. Frozen migration1/2 SQL/checksums неизменны; migration3 checksum `f0ccaa23555319ad3958ac9f3e1d9e6aa872558e4224c2066f2f6122818a9757`. Runtime требует3; explicit backup/upgrade принимает проверенные1/2/3, ledger/objects/metadata fail closed. Migration0→1→2→3 и2→3 транзакционны, повтор existing. Main schema2→3 выполнена после двух online backup с isolated restore, все18прежних таблиц сохранены по count+digest; [evidence](../../05-Test-Reports/STAGE_05_MAIN_UPGRADE.json).

`orders` фиксирует customer/kind, Draft/Registered, optimistic version и immutable registration snapshots. `order_items` хранит состав/визит, `assets` — физическую идентичность, `work_lots` — начальную операционную связь, `active_asset_visits` — PKasset invariant. `order_number_counters`, `order_commands`, `order_events` закрывают атомарность номера/receipt/audit. WorkLot quantity/unit/asset сверяется с item перед переходом; зарегистрированные order/items/lots неизменяемы. AS history читается через WorkLot. Receipt365d хранит минимальный результат, без полного PII snapshot. Полный контракт: [ORDER_AND_ASSET_IMPLEMENTATION](../02-Business-Workflows/ORDER_AND_ASSET_IMPLEMENTATION.md). Остальные предложенные сущности не реализованы.

## Stage06 — фактическая schema4 (05.11.2026)

Migration4 добавляет9таблиц: `service_catalog`, `service_catalog_revisions`, `tax_configuration_versions`, `service_price_versions`, `commercial_drafts`, `commercial_lines`, `commercial_acceptances`, `pricing_commands`, `pricing_events`; всего35. Frozen1–3 неизменны. Checksum4: `c7156e9f1b19112e40ba9aab3fcfc6a84ff8f3efb4ac4b76d7a874499ddd8350`. Runtime требует4; GET/import/build/render не мигрируют/seed. Неизвестная/поврежденная/production схема не заменяется пустой.

Для расширения CHECK orders выполнен контролируемый rebuild: maintenance-owned connection, FK OFF до BEGIN IMMEDIATE; orders_next/copy/drop-old/rename-new; восстановление indexes/triggers/dependencies; foreign_key_check доCOMMIT; FK ON вfinally. Постоянного отключения целостности, writable_schema или old-table→temp rename нет. Это последовательность [SQLite ALTER TABLE, other schema changes](https://www.sqlite.org/lang_altertable.html#otheralter). Состав/counters/номера/credentials/holds/history сохраняются; Draft/Registered автоматически не становятся Accepted.

Source revisions append-only, current-флаги переключаются транзакционно с CAS и partial UNIQUE. Composite FK ограничивают draft/order/item/service/price. UNIQUE service+item вdraft и UNIQUE acceptance order/draft защищают один scope и первый Accepted. Immutable guards не разрешают править принятое содержание, а Registered→Accepted требует сохранения intake и действительного commercial snapshot. WorkLot и active hold коммерческим переходом не освобождаются.

Main3→4 выполнен после baseline, согласованных online WAL backups и isolated restore; count+digest всех26прежних таблиц, metadata identity/bootstrap/ledger1–3 сохранены, integrityok/FK0. Повтор4→4existing. Новые9таблиц main пусты, owner/password/roles не пересоздавались. [Upgrade evidence](../../05-Test-Reports/STAGE_06_MAIN_UPGRADE.json); окончательная проверка main/gate — в [отчете Stage06](../../05-Test-Reports/STAGE_06_SERVICES_PRICING_REPORT.md). Same-Mac backup не заменяет независимый recovery.

Атомарный Accepted использует свежий staffguard внутри того же BEGIN IMMEDIATE, версии/review digest/актуальность/coverage/math, immutable snapshot+order+event+receipt. Команда actor+ID+fingerprint сохраняет365d replay и исходное required_permission; receipts минимальны, authcleanup к ним не применяется. Integer cents safe-range и BigInt intermediates задаются общим калькулятором, не REAL. [Полный контракт](../02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md).
