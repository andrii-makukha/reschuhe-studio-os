# SQLite и транзакции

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
