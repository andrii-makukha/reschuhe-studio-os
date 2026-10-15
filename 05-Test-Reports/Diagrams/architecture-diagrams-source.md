# Архитектурные схемы STAGE01

Автоматически собранное представление; редактировать следует исходные документы. Статус PROPOSED.

## 1. DATABASE_ARCHITECTURE

[Источник](../../03-Documentation/01-System-Architecture/DATABASE_ARCHITECTURE.md)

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

## 2. DEVELOPMENT_PRODUCTION_ARCHITECTURE

[Источник](../../03-Documentation/01-System-Architecture/DEVELOPMENT_PRODUCTION_ARCHITECTURE.md)

```mermaid
flowchart LR
  dev["Desktop исходники"] --> devRun["Next dev и тесты"]
  devRun --> synthetic["Изолированные синтетические данные"]
  dev --> build["Будущая сборка и подпись"]
  build --> app["Applications Studio OS.app"]
  app --> prod["Application Support StudioData"]
  app --> cache["Восстанавливаемый кэш"]
  prod --> encrypted["Зашифрованный внешний backup"]
```

## 3. FILE_STORAGE_ARCHITECTURE

[Источник](../../03-Documentation/01-System-Architecture/FILE_STORAGE_ARCHITECTURE.md)

```mermaid
flowchart LR
  command["Authorized media command"] --> pending["SQLite: Media and FileJob pending"]
  pending --> staging["Private staging: limits and validation"]
  staging --> publish["Unique immutable file: atomic rename"]
  publish --> finalize["SQLite: file ready and audit event"]
  publish --> crash["Crash before DB finalization"]
  crash --> reconcile["Reconcile by job ID, bytes and hash"]
  reconcile --> finalize
  staging --> failed["Error: bounded retry or reimport"]
```

## 4. INTEGRATION_BOUNDARIES

[Источник](../../03-Documentation/01-System-Architecture/INTEGRATION_BOUNDARIES.md)

```mermaid
flowchart LR
    internal["Внутренняя Studio OS: SQLite и файлы"] --> policy["Серверная проверка прав и цели"]
    policy --> projection["Явная allowlist-проекция"]
    projection --> queue["Будущий outbox: версия и повтор"]
    queue --> external["Отдельный портал или сервис паспорта"]
    customer["Авторизованный клиент"] --> external
    external --> publicView["Только разрешенные клиентские сведения"]
    internal --> private["Внутренние заметки и служебные данные"]
    private --> deny["Исключены из внешнего контракта"]
    shell["Локальная desktop-оболочка"] --> internal
    pos["Независимая E-Kasse"] --> manual["Ручной внешний reference"]
    manual --> internal
```

## 5. MACOS_DESKTOP_APPLICATION_ARCHITECTURE

[Источник](../../03-Documentation/01-System-Architecture/MACOS_DESKTOP_APPLICATION_ARCHITECTURE.md)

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

## 6. SYSTEM_ARCHITECTURE

[Источник](../../03-Documentation/01-System-Architecture/SYSTEM_ARCHITECTURE.md)

```mermaid
flowchart LR
  staff["Сотрудник"] --> shell["Будущая macOS .app"]
  shell --> ui["Next и React DE/RU"]
  ui --> gate["Авторизация и команды"]
  gate --> domain["Правила клиентов и заказов"]
  domain --> repo["SQLite Repository"]
  domain --> jobs["Файловые задачи"]
  repo --> db[("Локальная SQLite")]
  jobs --> files["Приватные файлы"]
  db --> backup["Согласованный backup"]
  files --> backup
  pos["E-Kasse iPad"] -. "Ручная внешняя ссылка" .-> gate
```

## 7. ASSET_MANAGEMENT

[Источник](../../03-Documentation/02-Business-Workflows/ASSET_MANAGEMENT.md)

```mermaid
flowchart LR
  owner["История владельцев"] --> asset["Постоянный Asset одной пары"]
  asset --> visitOne["WorkLot визита1"]
  asset --> visitTwo["WorkLot визита2"]
  visitOne --> itemOne["OrderItem и приемный снимок1"]
  visitTwo --> itemTwo["OrderItem и приемный снимок2"]
  itemOne --> orderOne["Заказ1"]
  itemTwo --> orderTwo["Заказ2"]
  visitOne --> treatOne["Услуги, QC и фото1"]
  visitTwo --> treatTwo["Услуги, QC и фото2"]
```

## 8. B2B_ORGANIZATION_WORKFLOW

[Источник](../../03-Documentation/02-Business-Workflows/B2B_ORGANIZATION_WORKFLOW.md)

```mermaid
flowchart TD
  org["ORG организация"] --> location["Площадки"]
  org --> unit["Подразделения и команды"]
  unit --> child["Вложенные подразделения"]
  org --> contact["Контакты и полномочия"]
  org --> billing["Billing profiles и договорные цены"]
  org --> first["Заказ B:30 пар"]
  org --> repeat["Новый заказ B:20 пар"]
  first --> firstFiles["Свои партии, фото, документы"]
  repeat --> repeatFiles["Своя независимая история"]
  payer["Отдельно выбранный плательщик"] --> billing
```

## 9. B2C_CUSTOMER_WORKFLOW

[Источник](../../03-Documentation/02-Business-Workflows/B2C_CUSTOMER_WORKFLOW.md)

```mermaid
flowchart LR
  search["Поиск клиента"] --> match{"Карточка найдена?"}
  match -->|Да| customer["Постоянный K номер"]
  match -->|Нет| create["Проверка дублей и создание"]
  create --> customer
  customer --> draft["Draft с двумя позициями"]
  draft --> inspect["Состояние, услуги, цена, срок"]
  inspect --> accept["Транзакционный прием и номер C"]
  accept --> tasks["Файлы и документ с отдельной готовностью"]
  tasks --> process["Обработка и контроль"]
  process --> handover["Выдача выбранных готовых пар"]
```

## 10. EMPLOYEE_RESPONSIBILITY

[Источник](../../03-Documentation/02-Business-Workflows/EMPLOYEE_RESPONSIBILITY.md)

```mermaid
flowchart LR
  queue["Очередь доступных партий"] --> request["Взять в работу"]
  request --> tx["BEGIN IMMEDIATE и version"]
  tx --> unique{"Активное назначение отсутствует?"}
  unique -->|Да| claim["Assignment и событие"]
  unique -->|Нет| conflict["Конфликт: показать исполнителя"]
  claim --> start["ServiceTreatment start"]
  start --> finish["Факт завершения"]
  finish --> qc["Контроль качества"]
```

## 11. FINANCIAL_BOUNDARIES

[Источник](../../03-Documentation/02-Business-Workflows/FINANCIAL_BOUNDARIES.md)

```mermaid
flowchart LR
    customer["Заказчик и отдельно плательщик"] --> order["Order Amount: согласованная стоимость"]
    order --> snapshot["OrderServiceSnapshot и редакции"]
    snapshot --> invoice["Будущий Invoice Amount: отдельный счет"]
    customer --> external["Независимая E-Kasse на iPad"]
    external --> proof["Внешний чек или платежное доказательство"]
    proof -. "Сотрудник регистрирует сведения" .-> payment["PaymentRecord: внутренний учет"]
    payment --> allocation["Allocation: одна сумма учитывается один раз"]
    invoice --> balance["Остаток по счету"]
    allocation --> balance
    order --> orderView["Остаток заказа: другая проекция"]
    allocation --> orderView
    balance --> reconciliation["Сверка и объяснимое расхождение"]
    orderView --> reconciliation
```

## 12. ORDER_LIFECYCLE

[Источник](../../03-Documentation/02-Business-Workflows/ORDER_LIFECYCLE.md)

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Accepted: Прием
  Accepted --> Scheduled: Планирование
  Accepted --> InProcessing: Начало
  Scheduled --> InProcessing: Начало
  InProcessing --> QualityControl: Операции завершены
  QualityControl --> ReadyForPickup: QC пройден
  QualityControl --> ReworkRequired: QC отклонен
  ReworkRequired --> InProcessing: Новая попытка
  InProcessing --> OnHold: Причина блокировки
  OnHold --> InProcessing: Возобновление
  ReadyForPickup --> HandedOver: Выдан весь остаток
  Accepted --> Cancelled: Отмена всего объема
  Scheduled --> Cancelled: Отмена всего объема
```

## 13. BACKUP_RECOVERY_ARCHITECTURE

[Источник](../../03-Documentation/04-Security/BACKUP_RECOVERY_ARCHITECTURE.md)

```mermaid
flowchart LR
  barrier["Pause commands and drain file jobs"] --> dbCopy["Online DB backup"]
  dbCopy --> manifest["Manifest from snapshot DB and immutable file pins"]
  manifest --> resume["Resume work"]
  manifest --> mediaCopy["Copy and hash pinned files"]
  mediaCopy --> encrypt["Authenticated encrypted bundle"]
  encrypt --> external["Read back external copy and verify"]
  external --> complete["Mark verified complete and release pins"]
  external --> failure["Keep prior verified copy and show error"]
```

## 14. THREAT_MODEL

[Источник](../../03-Documentation/04-Security/THREAT_MODEL.md)

```mermaid
flowchart TB
  person["Employee at studio Mac"] --> shell["Signed desktop shell"]
  shell --> capability["Exact origin and per-process capability"]
  capability --> auth["Employee session, role and object permission"]
  auth --> commands["Validated idempotent domain commands"]
  commands --> sqlite["SQLite transactions and audit events"]
  commands --> files["Private immutable media and documents"]
  sqlite --> backup["Verified encrypted backup"]
  files --> backup
  hostile["Foreign site or local process"] --> denied["No trusted capability: deny"]
  insider["Authorized insider"] --> auth
  osAdmin["OS admin or same-user malware"] --> residual["Residual risk: filesystem and memory access"]
```
