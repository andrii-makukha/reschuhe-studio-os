# Словарь данных и ограничения

> Реестр Stage01 ниже — историческая предложенная полная модель. Фактически реализованная проекция Stage04/schema2 приведена в дополнении в конце; она не объявляет остальные сущности созданными.

15.10.2026 · **PROPOSED / OWNER REVIEW**. Логическая модель для будущей реализации, не действующая схема. Таблицы в основной SQLite не создавались.

## Обозначения и общие правила

`ID` = TEXT UUIDv4, `T` = TEXT с серверным лимитом и нормализацией, `I` = INTEGER, `B` = INTEGER CHECK0/1, `TS` = INTEGER UTC milliseconds, `DATE` = TEXT YYYY-MM-DD, `J` = TEXT JSON с schemaVersion и валидатором, `MONEY` = INTEGER EUR cents, `?` = NULL допустим. Необязательное поле не заполняется фиктивной строкой. Ссылки FK — UUID, никогда фамилия/видимый номер/путь. Все таблицы STRICT.

Каждая строка ниже наследует **C**: `id ID PK; created_at TS; created_by ID? FK EmployeeAccount` (NULL только для документированного system actor). Mutable (**M**) добавляет `updated_at TS; version I>=1`; version проверяется командой. Append-only (**A**) не редактируется: исправление новой связанной записью. Delete-policy **R** = RESTRICT на используемые FK, архивирование вместо hard delete; **E** = удаление только процедурой retention с legal-hold/backup-pin guard; **X** = техническая очистка по TTL после безопасного завершения. Audit-поле `created_by` не заменяет AuditEvent: значимая команда атомарно пишет actor, reason, scope, changed-fields без лишних ПД.

Индексы на внешние ключи создаются явно, кроме уже покрытых composite-prefix; дополнительные поисковые индексы перечислены. Все UNIQUE трактуют NULL по правилам SQLite; требования «ровно одна связь» задаются CHECK. Cross-row условия описаны в последней колонке и проверяются write-service внутри BEGIN IMMEDIATE. FK не используют ON DELETE CASCADE для истории. Логические enum — TEXT CHECK по закрепленному набору версии схемы.

## Реестр сущностей

### ApplicationMetadata

Назначение: Идентичность набора и окружения. Тип: **M + C**.

- Поля: `dataset_id ID; environment T enum development/test/production; schema_version I>=0; format_version I; timezone T; currency T`.
- UNIQUE: dataset_id; единственная строка singleton_key=1.
- Индексы: нет.
- Изменение, удаление и аудит: R; dataset/environment совпадают с marker; изменение только migration/recovery, audit.

### SchemaMigration

Назначение: История схемы. Тип: **A + C**.

- Поля: `migration_no I; checksum T SHA256; app_version T; applied_at TS; outcome T`.
- UNIQUE: migration_no.
- Индексы: applied_at.
- Изменение, удаление и аудит: R; успешная запись вместе с migration, failed попытки в отдельном техническом журнале.

### EmployeeAccount

Назначение: Личный вход сотрудника. Тип: **M + C**.

- Поля: `login T normalized; display_name T; status T active/inactive; preferred_locale T de/ru; deactivated_at TS?`.
- UNIQUE: login.
- Индексы: status, display_name.
- Изменение, удаление и аудит: R; deactivate отзывает сессии и требует передачи активных назначений; audit.

### EmployeeRole

Назначение: Совмещение ролей. Тип: **M + C**.

- Поля: `employee_id ID FK EmployeeAccount; role T Admin/Management/Reception/ProcessingEmployee; revoked_at TS?`.
- UNIQUE: active(employee_id,role).
- Индексы: employee_id.
- Изменение, удаление и аудит: R; Admin не дает автоматически коммерческих полномочий; audit выдачи/отзыва.

### PasswordCredential

Назначение: Проверяемый пароль. Тип: **M + C**.

- Поля: `employee_id ID FK EmployeeAccount; password_hash T Argon2id; algorithm_version I; changed_at TS; must_change B`.
- UNIQUE: employee_id.
- Индексы: нет.
- Изменение, удаление и аудит: R; только credential service, hash никогда не уходит в UI/log/export.

### EmployeeSession

Назначение: Серверная сессия. Тип: **M + C**.

- Поля: `employee_id ID FK EmployeeAccount; token_hash T; process_instance_id ID; expires_at TS; idle_expires_at TS; revoked_at TS?`.
- UNIQUE: token_hash.
- Индексы: employee_id, expires_at.
- Изменение, удаление и аудит: X; crash/deactivate/logout отзывает, plaintext token только cookie; audit login outcome без секрета.

### CustomerAccount

Назначение: Общий контрагент. Тип: **M + C**.

- Поля: `kind T B2C/B2B; display_number T; status T active/archived/merged; merged_into_id ID? FK CustomerAccount`.
- UNIQUE: display_number.
- Индексы: kind,status.
- Изменение, удаление и аудит: R/E; ровно один subtype правильногоkind; merge только контролируемой командой; audit.

### PrivateCustomer

Назначение: Частный клиент. Тип: **M + C**.

- Поля: `account_id ID FK CustomerAccount; first_name T; last_name T; preferred_contact T?; preferred_document_locale T de/ru; privacy_notice_version T?; notice_ack_at TS?`.
- UNIQUE: account_id.
- Индексы: last_name,first_name.
- Изменение, удаление и аудит: R/E; account.kind=B2C; имя не UNIQUE; исправление не переписывает snapshots.

### Organization

Назначение: Юридический заказчик. Тип: **M + C**.

- Поля: `account_id ID FK CustomerAccount; legal_name T; trading_name T?; legal_form T?; registration_no T?; vat_id T?; external_customer_ref T?`.
- UNIQUE: account_id.
- Индексы: legal_name.
- Изменение, удаление и аудит: R/E; account.kind=B2B; налоговый профиль не выводить из названия; rename audit, paths unchanged.

### Address

Назначение: Структурированный адрес. Тип: **M + C**.

- Поля: `account_id ID FK CustomerAccount; label T?; street T?; house_number T?; address_extra T?; postal_code T?; city T?; country_code T ISO; valid_to TS?`.
- UNIQUE: нет.
- Индексы: account_id, postal_code.
- Изменение, удаление и аудит: R/E; обязательность по цели; исторический документ хранит копию в snapshot.

### Location

Назначение: Площадка организации. Тип: **M + C**.

- Поля: `organization_id ID FK Organization; name T; address_id ID? FK Address; active B`.
- UNIQUE: нет.
- Индексы: organization_id,active.
- Изменение, удаление и аудит: R; Address того же account; ссылка в заказе проверяется; archive audit.

### OrganizationalUnit

Назначение: Команда или отдел. Тип: **M + C**.

- Поля: `organization_id ID FK Organization; parent_id ID? FK OrganizationalUnit; name T; external_code T?; active B`.
- UNIQUE: active(organization_id,external_code) при ненулевомcode.
- Индексы: organization_id,parent_id.
- Изменение, удаление и аудит: R; parent той жеorganization, не self и безцикла; archive/reparent audit.

### Contact

Назначение: Контакт для связи. Тип: **M + C**.

- Поля: `account_id ID FK CustomerAccount; unit_id ID? FK OrganizationalUnit; first_name T?; last_name T?; role_label T?; phone_raw T?; phone_normalized T?; email T?; email_normalized T?; active B`.
- UNIQUE: нет.
- Индексы: account_id, phone_normalized, email_normalized.
- Изменение, удаление и аудит: R/E; хотя бы один способ идентификации/связи по политике; общие контакты не UNIQUE.

### ContactAuthorization

Назначение: Полномочия представителя. Тип: **M + C**.

- Поля: `contact_id ID FK Contact; account_id ID FK CustomerAccount; scope T approve_terms/submit/receive/billing; evidence T?; valid_from TS; valid_to TS?; revoked_at TS?`.
- UNIQUE: active(contact_id,account_id,scope).
- Индексы: account_id,scope.
- Изменение, удаление и аудит: R/E; не подразумевается из Contact; проверка оснований; audit.

### BillingProfile

Назначение: Текущие реквизиты плательщика. Тип: **M + C**.

- Поля: `account_id ID FK CustomerAccount; address_id ID? FK Address; recipient_name T; tax_profile_code T?; delivery_channel T?; email T?; active B`.
- UNIQUE: нет.
- Индексы: account_id,active.
- Изменение, удаление и аудит: R/E; принадлежностьaddress и подтвержденный профиль; счет получает snapshot.

### CustomerMerge

Назначение: Прослеживаемое объединение. Тип: **A + C**.

- Поля: `source_account_id ID FK CustomerAccount; target_account_id ID FK CustomerAccount; reason T; moved_links_snapshot J; command_id ID`.
- UNIQUE: source_account_id.
- Индексы: target_account_id.
- Изменение, удаление и аудит: R; нет циклов/разныхнесовместимыхkind; сохраняется alias старого номера/история.

### Asset

Назначение: Физическая пара. Тип: **M + C**.

- Поля: `display_number T; category T; brand T?; model T?; color T?; size_value T?; material T?; identifying_marks T?; status T active/archived; external_tag T?; tag_account_id ID? FK CustomerAccount`.
- UNIQUE: display_number; active(tag_account_id,external_tag) если утверждена маркировка.
- Индексы: brand,model, tag_account_id.
- Изменение, удаление и аудит: R/E; не создает идентичность по похожим признакам; audit явной связи.

### AssetOwnership

Назначение: История владельцев. Тип: **A + C**.

- Поля: `asset_id ID FK Asset; owner_account_id ID? FK CustomerAccount; valid_from TS; valid_to TS?; basis T; supersedes_id ID? FK AssetOwnership`.
- UNIQUE: нет.
- Индексы: asset_id,valid_from.
- Изменение, удаление и аудит: R/E; интервалы без противоречий, unknown owner допустим; корректировка новой записью.

### ActiveAssetVisit

Назначение: Исключение двух открытых визитов. Тип: **M + C**.

- Поля: `asset_id ID FK Asset; work_lot_id ID FK WorkLot; order_id ID FK Order`.
- UNIQUE: asset_id; work_lot_id.
- Индексы: order_id.
- Изменение, удаление и аудит: X после физическойвыдачи/возврата; не очищать только по Cancelled; guard scope.

### Order

Назначение: Одно обращение. Тип: **M + C**.

- Поля: `customer_account_id ID FK CustomerAccount; payer_account_id ID FK CustomerAccount; location_id ID? FK Location; unit_id ID? FK OrganizationalUnit; billing_profile_id ID? FK BillingProfile; segment T C/B; order_number T?; accepted_at TS?; accepted_year I?; lifecycle T; due_at TS?; active_revision_id ID? FK OrderRevision; hold_reason T?`.
- UNIQUE: order_number при ненулевом.
- Индексы: customer_account_id,accepted_at; payer_account_id; lifecycle,due_at.
- Изменение, удаление и аудит: R/E; Draft no number; Accepted требует номер/revision; unit/location customer; payerbilling matched; audit.

### OrderRevision

Назначение: Согласованные условия и участники. Тип: **A + C**.

- Поля: `order_id ID FK Order; revision_no I; participants_snapshot J; terms_snapshot J; accepted_by ID FK EmployeeAccount; customer_approval_basis T; reason T; supersedes_id ID? FK OrderRevision`.
- UNIQUE: order_id,revision_no.
- Индексы: order_id,created_at.
- Изменение, удаление и аудит: R/E; snapshot включаетcustomer/payer/contact/sender/recipient, реальные реквизиты и doclocale; старые версии неизменны.

### OrderItem

Назначение: Коммерческая позиция визита. Тип: **M + C**.

- Поля: `order_id ID FK Order; line_no I; accepted_quantity I>0; unit T pair; item_kind T individual/group; intake_snapshot J; customer_item_ref T?; cancelled_quantity I>=0`.
- UNIQUE: order_id,line_no.
- Индексы: order_id.
- Изменение, удаление и аудит: R/E; individualqty1; cancelled<=accepted; initialacceptsnapshot неизменен, correctionrevision; суммаleafqty=accepted.

### OrderServiceSnapshot

Назначение: Условия конкретной услуги. Тип: **A + C**.

- Поля: `revision_id ID FK OrderRevision; order_item_id ID FK OrderItem; scope_work_lot_id ID? FK WorkLot; service_id ID FK ServiceCatalog; service_code T; label_snapshot J; service_quantity I>0; unit_gross_cents MONEY>=0; discount_snapshot J; tax_num I?; tax_den I?>0; tax_exemption_basis T?; gross_cents MONEY>=0; tax_cents MONEY>=0; calculation_version T; source_price_entry_id ID? FK PriceListEntry; source_agreement_entry_id ID? FK AgreementEntry`.
- UNIQUE: revision_id,order_item_id,service_code,scope ordinal.
- Индексы: order_item_id,revision_id.
- Изменение, удаление и аудит: R/E; quantityscope nonoverlap per revision/service, totals selectedactive revision only; не суммировать superseded snapshots.

### WorkLot

Назначение: Однородная рабочая партия. Тип: **M + C**.

- Поля: `order_item_id ID FK OrderItem; asset_id ID? FK Asset; quantity I>0; state T; custody_state T held/handed/returned; due_at TS?; service_scope_snapshot J; retired_at TS?; hold_reason T?; return_state T?`.
- UNIQUE: нет.
- Индексы: order_item_id,retired_at; state,due_at; asset_id.
- Изменение, удаление и аудит: R/E; asset=>quantity1; split atomic leafsum; retired исключается; cancelled может оставаться held до return.

### LotLineage

Назначение: Происхождение split/merge. Тип: **A + C**.

- Поля: `parent_lot_id ID FK WorkLot; child_lot_id ID FK WorkLot; operation_id ID; operation_kind T split/merge; quantity_contributed I>0`.
- UNIQUE: parent_lot_id,child_lot_id.
- Индексы: child_lot_id; operation_id.
- Изменение, удаление и аудит: R; acyclic sameOrderItem; суммы участия сохраняют количество, parentsretired.

### Assignment

Назначение: Активная ответственность. Тип: **M + C**.

- Поля: `work_lot_id ID FK WorkLot; operation_key T; employee_id ID FK EmployeeAccount; quantity I>0; status T assigned/claimed/completed/released; assigned_by ID FK EmployeeAccount; started_at TS?; ended_at TS?; reason T?`.
- UNIQUE: partial active(work_lot_id,operation_key).
- Индексы: employee_id,status; work_lot_id.
- Изменение, удаление и аудит: R; activeemployee; quantity=lotqty; immutable past facts; reassignment event.

### ServiceTreatment

Назначение: Факт выполнения и попытка. Тип: **M + C**.

- Поля: `work_lot_id ID FK WorkLot; service_snapshot_id ID FK OrderServiceSnapshot; assignment_id ID FK Assignment; attempt_no I>0; employee_id ID FK EmployeeAccount; quantity I>0; started_at TS; completed_at TS?; outcome T pending/success/rework/aborted; internal_note T?`.
- UNIQUE: work_lot_id,service_snapshot_id,attempt_no.
- Индексы: work_lot_id; employee_id,completed_at.
- Изменение, удаление и аудит: R/E; после completeimmutable, correctionappend; scope/quantityпроверяются; передачаисполнителя новыйAssignment.

### TreatmentProvenance

Назначение: Наследование результата после split. Тип: **A + C**.

- Поля: `work_lot_id ID FK WorkLot; source_treatment_id ID FK ServiceTreatment; inherited_quantity I>0`.
- UNIQUE: work_lot_id,source_treatment_id.
- Индексы: source_treatment_id.
- Изменение, удаление и аудит: R; не новый труд, quantity<=lotqty; источник ancestor поlineage; rework не наследует успех ошибочно.

### QualityCheck

Назначение: Контроль результата. Тип: **A + C**.

- Поля: `work_lot_id ID FK WorkLot; treatment_id ID? FK ServiceTreatment; employee_id ID FK EmployeeAccount; quantity I>0; outcome T pass/rework; reason T?; override_basis T?`.
- UNIQUE: нет.
- Индексы: work_lot_id,created_at.
- Изменение, удаление и аудит: R/E; quantity=lotqty, иное splitfirst; permission и selfcheckpolicy; событие.

### Handover

Назначение: Факт выдачи или возврата. Тип: **A + C**.

- Поля: `order_id ID FK Order; kind T regular/return_after_cancel; recipient_snapshot J; employee_id ID FK EmployeeAccount; handed_at TS; debt_override_reason T?; command_id ID`.
- UNIQUE: command_id.
- Индексы: order_id,handed_at.
- Изменение, удаление и аудит: R/E; regular readyguard, returncancelled Management; receipt jobs separate.

### HandoverLine

Назначение: Конкретный объем передачи. Тип: **A + C**.

- Поля: `handover_id ID FK Handover; work_lot_id ID FK WorkLot; quantity I>0`.
- UNIQUE: work_lot_id для финальной передачи.
- Индексы: handover_id.
- Изменение, удаление и аудит: R/E; quantity=leafqty; sameOrder; custody becomeshanded/returned; нет повторной передачи.

### ServiceCatalog

Назначение: Стабильная услуга. Тип: **M + C**.

- Поля: `code T; category T cleaning/care/drying/disinfection/protection; label_de T; label_ru T; applicability J; active B`.
- UNIQUE: code.
- Индексы: category,active.
- Изменение, удаление и аудит: R; deactivate не меняет историческийlabel, нетреальныхцен.

### PriceListVersion

Назначение: Версия общего прайса. Тип: **A + C**.

- Поля: `list_code T; revision_no I; valid_from TS; valid_to TS?; currency T EUR; price_mode T gross; published_at TS?`.
- UNIQUE: list_code,revision_no.
- Индексы: list_code,valid_from.
- Изменение, удаление и аудит: R; опубликованная immutable; пересечения блокируются/явныйприоритет, не произвольный выбор.

### PriceListEntry

Назначение: Строка прайса. Тип: **A + C**.

- Поля: `price_list_version_id ID FK PriceListVersion; service_id ID FK ServiceCatalog; applicability_key T; unit_gross_cents MONEY>=0; tax_profile_code T?`.
- UNIQUE: price_list_version_id,service_id,applicability_key.
- Индексы: service_id.
- Изменение, удаление и аудит: R; применимость/размер/категория выраженыверсионированнымключом; копированиевsnapshot.

### AgreementVersion

Назначение: Версия договорных цен. Тип: **A + C**.

- Поля: `account_id ID FK CustomerAccount; agreement_code T; revision_no I; valid_from TS; valid_to TS?; approved_basis T; currency T EUR; terms_snapshot J`.
- UNIQUE: account_id,agreement_code,revision_no.
- Индексы: account_id,valid_from.
- Изменение, удаление и аудит: R/E; конфликт применимости требуетвыбораManagement, не тихийfallback.

### AgreementEntry

Назначение: Строка соглашения. Тип: **A + C**.

- Поля: `agreement_version_id ID FK AgreementVersion; service_id ID FK ServiceCatalog; applicability_key T; unit_gross_cents MONEY>=0; discount_rule J?; tax_profile_code T?`.
- UNIQUE: agreement_version_id,service_id,applicability_key.
- Индексы: service_id.
- Изменение, удаление и аудит: R; опубликованное неизменно, историякопируется.

### PaymentRecord

Назначение: Внутренний ledger платежей. Тип: **A + C**.

- Поля: `payer_account_id ID FK CustomerAccount; kind T payment/external_refund/internal_reversal; signed_cents MONEY; currency T EUR; method T external_cash/external_card/bank/other_confirmed; occurred_at TS; external_reference T?; external_system T?; reverses_id ID? FK PaymentRecord; refunds_payment_id ID? FK PaymentRecord; reconciliation_state T pending/confirmed/disputed; evidence_file_id ID? FK FileVersion; reason T?; command_id ID`.
- UNIQUE: command_id.
- Индексы: payer_account_id,occurred_at; external_system,external_reference nonunique.
- Изменение, удаление и аудит: R/E; payment>0; external_refund<0 и подтвержденный внешний факт, cumulative refunds<=доступного оригинала; internal_reversal точная противоположность ошибочной записи, единственный reversal оригинала, не движение денег; ссылка кассы не fiscal proof; audit Management.

### PaymentAllocation

Назначение: Распределение одного платежа. Тип: **A + C**.

- Поля: `payment_record_id ID FK PaymentRecord; order_id ID? FK Order; invoice_id ID? FK Invoice; origin_order_id ID FK Order; invoice_line_id ID? FK InvoiceLine; signed_cents MONEY; supersedes_id ID? FK PaymentAllocation; reason T?`.
- UNIQUE: нет.
- Индексы: payment_record_id; order_id; invoice_id.
- Изменение, удаление и аудит: R/E; ровно одна target order/invoice; order target=origin_order; invoice target содержит origin_order через InvoiceOrderAllocation, несколько строк распределяются отдельно; сумма signed allocations ограничена чистым доступным платежом; reallocation компенсирующими парами, без нового Payment; audit.

### Invoice

Назначение: Будущий счет и корректировка. Тип: **M + C**.

- Поля: `invoice_number T?; payer_account_id ID FK CustomerAccount; status T draft/issued/corrected; issued_at TS?; service_date DATE?; corrects_invoice_id ID? FK Invoice; snapshot J?; gross_cents MONEY; tax_cents MONEY; currency T EUR`.
- UNIQUE: invoice_number приissued.
- Индексы: payer_account_id,issued_at.
- Изменение, удаление и аудит: R/E; номеротдельноOrder, issuedimmutable кромеlinkstatus; futureнеimplemented.

### InvoiceLine

Назначение: Будущая строка счета. Тип: **A + C**.

- Поля: `invoice_id ID FK Invoice; line_no I; label T; quantity I; net_cents MONEY; tax_cents MONEY; gross_cents MONEY; tax_num I?; tax_den I?>0; exemption_basis T?`.
- UNIQUE: invoice_id,line_no.
- Индексы: invoice_id.
- Изменение, удаление и аудит: R/E; issued snapshot, коррекции со ссылкой/темжеalgorithm.

### InvoiceOrderAllocation

Назначение: Связь счета с заказом. Тип: **A + C**.

- Поля: `invoice_line_id ID FK InvoiceLine; order_service_snapshot_id ID FK OrderServiceSnapshot; billed_quantity I; gross_cents MONEY`.
- UNIQUE: нет.
- Индексы: order_service_snapshot_id.
- Изменение, удаление и аудит: R/E; samepayer/согласованнаямодель, не выставлятьтотжеобъемдважды; partialinvoice future.

### Document

Назначение: Тип и область документа. Тип: **M + C**.

- Поля: `order_id ID? FK Order; handover_id ID? FK Handover; invoice_id ID? FK Invoice; type T Auftragsschein/Annahmebeleg/Bearbeitungsprotokoll/Abholschein/Rechnung; current_version_id ID? FK DocumentVersion`.
- UNIQUE: нет.
- Индексы: order_id,type; invoice_id.
- Изменение, удаление и аудит: R/E; scopeпроверяетсятипом, внутреннийprotocol не клиентскийпоумолчанию.

### DocumentVersion

Назначение: Неизменяемый выпуск. Тип: **A + C**.

- Поля: `document_id ID FK Document; version_no I; locale T de/ru; template_version T; input_snapshot J; snapshot_frozen_at TS; generation_state T pending/ready/error; lifecycle T draft/frozen/issued/superseded/void; file_version_id ID? FK FileVersion; file_job_id ID? FK FileJob; issued_at TS?; supersedes_id ID? FK DocumentVersion; reason T?`.
- UNIQUE: document_id,version_no.
- Индексы: issued_at.
- Изменение, удаление и аудит: R/E; input snapshot после frozen неизменен; lifecycle/file-state меняются только системой с audit; issued_at задается при ready+permission; superseded/void не стирают issued_at/байты; print только ready; для Rechnung отдельные формальные корректировки.

### PrintEvent

Назначение: Попытка печати/экспорта. Тип: **A + C**.

- Поля: `document_version_id ID FK DocumentVersion; employee_id ID FK EmployeeAccount; action T print/export; outcome T requested/driver_accepted/failed; error_code T?`.
- UNIQUE: нет.
- Индексы: document_version_id,created_at.
- Изменение, удаление и аудит: R/E; driveraccepted не физическаяпечать; destinationPIIнеlog.

### Media

Назначение: Контекст фото визита. Тип: **M + C**.

- Поля: `order_item_id ID FK OrderItem; work_lot_id ID? FK WorkLot; treatment_id ID? FK ServiceTreatment; phase T before/inspection/processing/QC/after; captured_at TS?; received_at TS; original_file_version_id ID? FK FileVersion; preview_file_version_id ID? FK FileVersion; import_state T pending/ready/error; file_job_id ID FK FileJob; scope_note T?`.
- UNIQUE: нет.
- Индексы: order_item_id,phase; work_lot_id.
- Изменение, удаление и аудит: R/E; pending допускает NULL original; ready требует original FileVersion ready с проверенными metadata; scope FK одного визита; оригинал не overwrite, EXIF недоверен, доступ проверяется; audit.

### FileVersion

Назначение: Неизменяемые байты. Тип: **M + C**.

- Поля: `relative_path T; variant T original/preview/document; mime_type T?; byte_length I?>=0; sha256 T?; width_px I?>0; height_px I?>0; orientation I?; metadata_policy_version T?; state T pending/ready/error/quarantined/missing/corrupt; source_file_id ID? FK FileVersion; error_code T?`.
- UNIQUE: relative_path.
- Индексы: state; sha256 nonunique.
- Изменение, удаление и аудит: E; pending допускает неизвестные metadata; ready требует MIME/bytes/hash и размеры для image; ready bytes immutable; source_file_id связывает preview; контекст через Media/DocumentVersion, no dangling ready files; paths server-generated relative; GC pin/hold/ref guard; audit.

### FileJob

Назначение: Согласование SQLite и файлов. Тип: **M + C**.

- Поля: `kind T; scope_id ID; payload J; idempotency_key T; state T pending/running/ready/error; attempts I>=0; next_attempt_at TS?; lease_owner T?; lease_expires_at TS?; last_error_code T?`.
- UNIQUE: idempotency_key.
- Индексы: state,next_attempt_at; lease_expires_at.
- Изменение, удаление и аудит: R/X; typedkindопределяетscopeFKпроверку, lease/retry/reconcile; PIIpayloadминимально.

### Sequence

Назначение: Транзакционные счетчики. Тип: **M + C**.

- Поля: `scope T customer/organization/asset/order/invoice; year I; segment T; next_value I>0`.
- UNIQUE: scope,year,segment.
- Индексы: нет.
- Изменение, удаление и аудит: R; incrementinsideaccepttransaction, глобальныеyear0; номеранеreuse.

### IdempotencyRecord

Назначение: Повтор команды без эффекта. Тип: **A + C**.

- Поля: `actor_id ID FK EmployeeAccount; operation T; command_id ID; payload_sha256 T; response_snapshot J; completed_at TS`.
- UNIQUE: actor_id,operation,command_id.
- Индексы: completed_at.
- Изменение, удаление и аудит: R дляфинансы/номера; resultcommitатомарно; не хранитьсекреты/лишниеПД.

### AuditEvent

Назначение: Прослеживаемость действий. Тип: **A + C**.

- Поля: `actor_id ID? FK EmployeeAccount; event_type T; aggregate_type T; aggregate_id ID; command_id ID?; occurred_at TS; reason T?; changes J`.
- UNIQUE: нет.
- Индексы: aggregate_type,aggregate_id,occurred_at; actor_id,occurred_at; command_id.
- Изменение, удаление и аудит: R/E; typedaggregateFKпроверка, noсекреты; appendнеозначаетOSадминtamperproof.

### AssetLinkCorrection

Назначение: Исправление идентичности. Тип: **A + C**.

- Поля: `work_lot_id ID FK WorkLot; old_asset_id ID? FK Asset; new_asset_id ID? FK Asset; reason T; evidence_snapshot J`.
- UNIQUE: нет.
- Индексы: work_lot_id,created_at.
- Изменение, удаление и аудит: R/E; проверкаactivevisitиscope, снимки/файлынепереписывать.

### BackupRun

Назначение: Согласованный backup. Тип: **M + C**.

- Поля: `backup_id ID; dataset_id ID; schema_version I; app_version T; state T pending/copying/verified/error; snapshot_at TS?; privacy_ledger_watermark I>=0; manifest_sha256 T?; encryption_format T?; destination_label T?; verified_at TS?; error_code T?`.
- UNIQUE: backup_id.
- Индексы: state,created_at.
- Изменение, удаление и аудит: R/X; успешенпослеverify, не пофактукопирования; keys/pathнеlog.

### BackupManifestEntry

Назначение: Состав и pin файлов. Тип: **A + C**.

- Поля: `backup_run_id ID FK BackupRun; file_version_id ID? FK FileVersion; relative_path T; sha256 T; byte_length I; pin_until TS?`.
- UNIQUE: backup_run_id,relative_path.
- Индексы: file_version_id,pin_until.
- Изменение, удаление и аудит: X послеreleasepin/retention; DBsnapshot+readyfiles+templates, noкэш.

### RetentionRule

Назначение: Версия политики хранения. Тип: **A + C**.

- Поля: `record_class T; version_no I; legal_basis T; purpose T; duration_spec J; start_event T; approved_by ID? FK EmployeeAccount; approved_at TS?`.
- UNIQUE: record_class,version_no.
- Индексы: record_class.
- Изменение, удаление и аудит: R; закон/инженерияразличены, сроки8/10/6неуниверсальны, specialistreview.

### LegalHold

Назначение: Приостановка удаления. Тип: **M + C**.

- Поля: `aggregate_type T; aggregate_id ID; reason T; imposed_at TS; released_at TS?; released_by ID? FK EmployeeAccount`.
- UNIQUE: нет.
- Индексы: aggregate_type,aggregate_id,released_at.
- Изменение, удаление и аудит: R/E; удержаниераспространяетсясвязанныедоказательства, releaseaudit.

### SystemSetting

Назначение: Версионируемые настройки. Тип: **M + C**.

- Поля: `key T; value J; sensitivity T public/internal; approved_basis T?`.
- UNIQUE: key.
- Индексы: нет.
- Изменение, удаление и аудит: R; секретыотдельноKeychain, taxprofileтолькопроверенный; audit.

### RecordRetention

Назначение: назначить политику конкретной записи. Тип: **M + C**.

- Поля: `aggregate_type T; aggregate_id ID; retention_rule_id ID FK RetentionRule; purpose T; start_at TS?; retain_until TS?; next_review_at TS; decision_basis T; policy_version I`.
- UNIQUE: aggregate_type,aggregate_id,purpose. Индексы: retain_until,next_review_at; retention_rule_id.
- Изменение/удаление/аудит: E; typed scope проверяет write-service; отсутствие срока не означает бессрочное разрешение; LegalHold имеет приоритет; каждая смена основания фиксируется.

### DeletionRun

Назначение: контролируемое удаление/ограничение и фактический результат. Тип: **M + C**.

- Поля: `dataset_id ID; request_id ID; scope_snapshot J с opaque IDs; reason_code T; state T pending/tombstoned/partial/completed/error; authorized_by ID FK EmployeeAccount; started_at TS?; completed_at TS?; result_counts J; error_codes J; privacy_ledger_sequence I?`.
- UNIQUE: request_id. Индексы: state,created_at; dataset_id,privacy_ledger_sequence.
- Изменение/удаление/аудит: R/E; completed только после удаления/обоснованного ограничения и долговременной независимой записи результата; partial не объявляется completed. Результаты по файлам — FileJob, без копирования удаляемых ПД в журнал.

### PrivacyLedgerEntry

Назначение: независимый от восстанавливаемого snapshot журнал завершенных удалений, ограничений и hold. Тип: **A + C**, логический контракт отдельного зашифрованного append-журнала, не FK-таблица основной DB.

- Поля: `dataset_id ID; sequence I>0; event_id ID; event_type T deletion_completed/restriction_set/restriction_released/hold_set/hold_released; occurred_at TS; object_refs J с opaque IDs; deletion_run_id ID?; previous_digest T; entry_digest T; authenticated_envelope_version T; durable_copy_confirmed_at TS?`.
- UNIQUE: dataset_id,sequence и event_id. Индекс: dataset_id,sequence.
- Изменение/удаление/аудит: R; монотонная sequence и authenticated envelope; ключ отдельно. Это не гарантия от OS-admin tampering. Завершение удаления требует долговременного обновления независимой копии; при недоступности носителя остается partial/pending.

## Связи и обязательные guards

Order→CustomerAccount/payer; Organization→units/locations/contacts; Order→OrderRevision/OrderItem; OrderItem→WorkLot→Asset; WorkLot→Assignment/Treatment/QC/Handover; Media→OrderItem+FileVersion. Количество и цена считаются из разных источников: leafWorkLot для физического объема, активная OrderRevision/OrderServiceSnapshot для согласованных сумм. Нельзя суммировать все исторические revision или retired партии.

Область FileJob/AuditEvent/LegalHold содержит typed discriminator и UUID. Это намеренно контролируемая ссылка: обычный SQLite FK не может указывать на разные таблицы. Единственный write-service проверяет существование/принадлежность; периодическая reconciliation ищет dangling references. Остальные бизнес-связи используют реальные FK. Для реализации допустимо разделить jobpayload по типам, не ослабляя guards.

Циклические pointers Order.active_revision и Document.current_version устанавливаются в транзакции после вставки родителя/версии; применяются deferred FK или сначала NULL. CHECK для Accepted проверяется на commit прикладной командой; нельзя объявлять невозможную immediate CHECK, которая мешает созданию обеих строк.

События не содержат полные контактные карточки по умолчанию; необходимые приемные снимки остаются в OrderRevision. У каждой категории есть retention purpose; ограничения удаления не являются разрешением хранить все бессрочно. Реальная SQL-схема и миграции требуют отдельного этапа и интеграционных тестов этих guards.

[SQLite](DATABASE_ARCHITECTURE.md) · [Предметная модель](DOMAIN_MODEL.md) · [Файлы](FILE_STORAGE_ARCHITECTURE.md) · [Финансы](../02-Business-Workflows/FINANCIAL_BOUNDARIES.md) · [Решения](../00-Project-Management/DECISION_LOG.md).

## Уточнения согласованности после аудита

Коммерческий scope, указывающий на WorkLot, является **неизменным корнем lineage**, даже после retirement. Для каждой действующей OrderRevision услуга распространяется на активных потомков корня; quantity и сумма исходной коммерческой строки не пересчитываются по числу потомков. Один leaf не может быть покрыт двумя строками той же услуги в одной revision без явно разных согласованных операций. Split переносит покрытие; merge допустим только при одинаковом полном наборе scope и совместимом происхождении обработки. Нельзя объединить scoped и unscoped части, потеряв область дополнительной услуги. Перед новым revision coverage валидируется в транзакции.

A означает неизменность содержания, а технические generation/lifecycle поля DocumentVersion и завершение ServiceTreatment разрешены по явной state machine до/после frozen/complete; это исключения, описанные в сущности, с audit. AssetOwnership исправляется новой superseding записью; effective intervals выбираются по последней подтвержденной версии. Переход владельца оформляется закрывающей версией прежнего интервала и новым интервалом одной командой, исходная запись остается.

PrivacyLedger хранится отдельно от заменяемого StudioData: `~/Library/Application Support/ReSchuhe Studio OS/PrivacyLedger/`, с защищенной независимой копией у владельца/на шифрованном носителе. Backup manifest фиксирует watermark. Restore проверяет актуальную последовательность, применяет более новые завершенные удаления/ограничения/hold и не открывает сотрудникам старые данные, если актуальность ledger нельзя подтвердить. Recovery mode с ограниченным доступом администратора остается доступен для восстановления самого журнала.

## Stage04 — реализованная проекция словаря (04.11.2026)

`CustomerAccount` реализован как `customer_accounts`: UUIDv4, kind B2C/B2B, неизменный display_number, status active/archived, version, UTC created/updated и employee FK. Статус merged и CustomerMerge отсутствуют. Internal private_customer_id/organization_id — серверные own-ID pointers deferred1:1; в DTO они не выдаются.

`private_customers` содержит обязательный display_name и nullable first_name/last_name; пользователь не обязан выдумывать фамилию. `organizations` содержит обязательное name, nullable legal_name/trading_name и primary_contact_id. Legal form, registration/vat, BillingProfile и прочая будущая юридическая модель не реализованы. Общие phone_raw/email_raw и один текущий структурированный адрес находятся в аккаунте; не заполненные поля — NULL. Address DTO не является отдельной таблицей в schema2.

`organization_contacts`: organization_id, optional unit_id, display_name, optional first/last/role_label, исходные phone/email, отдельные search keys, собственный status/version и employee/time metadata. ContactAuthorization не реализована: role_label описательный. Primary хранится единственным pointer организации, не независимыми флажками. `organization_units`: организация, optional parent, name, status/version и metadata. Контакт не становится сотрудником или плательщиком.

Точные клиентские типы и пределы находятся в `01-Application/src/customer-workspace/customer-contract.ts`: display/name200, first/last100, phone80, email254, role160, street/extra160, house/postal32, city120, country2. Country проверяется по формату, не юридически. Все это DEVELOPMENT DEFAULT / OWNER REVIEW. Query160, page20/max50, offset≤10000; unit depth≤8 на уровне сервиса.

`customer_sequences` содержит kind PK и next_value; K/ORG не сбрасываются по годам. `customer_commands` имеет PK(actor_id,command_id), operation, payload_digest, минимальный result_json, completed/expires timestamps. Replay365 дней, затем сохраненный key отказывает COMMAND_EXPIRED; автоматической очистки нет. `customer_events` — account/target/actor/command IDs, event type, UTC time, previous/entity/account versions и changed-fields, без полного прежнего клиентского содержания. Auth TTL30/90 дней на них не распространяется.

Изменения optional fields используют PATCH: omitted сохраняет, explicit NULL очищает; частичный address не стирает остальные части. Aggregate account.version повышается при любой child mutation; собственная child version проверяется дополнительно. Полные правила активности, primary, поиска и повторов: [руководство](../02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md). Остальные сущности полного реестра остаются предложением, не фактической схемой.


## Stage05 — реализованные поля заказов и вещей

`orders`: UUID, неизменный account_id/kind, lifecycle Draft/Registered, nullable display_number (только Registered), version, optional contact_id/unit_id/notes, customer/contact/unit snapshot JSON, авторы и UTC milliseconds времени. HandedOver только prepared historical fixture, runtime transition отсутствует.

`order_items`: UUID/order_id/position, mode new/existing/group, unit pair/piece, integer quantity, optional asset_id, explicit identity_confirmed для existing, обязательные category/description, nullable brand/model/size/color/material/identifying_marks, visit-specific condition_note/observations/due_date, version/timestamps. AS проекция в DTO nullable до регистрации/new и всегдаnull дляgroups. `assets`: UUID/account_id/kind/display_number, immutable unit/identity, текущие описательные признаки/version/authors/times. Передача между клиентами отсутствует.

`work_lots`: UUID/order/item, individual/group, unit/quantity, optional asset_id и lifecycle; один initial lot на item. `active_asset_visits`: asset PK, order/worklot compoundFK, started_at. `order_number_counters`: globalasset либо order:Berlinyear:C/B. `order_commands`: actor+commandID PK, operation+payload_digest, minimal result_json, completed/expires. `order_events`: order/entity/actor, event_type, versions/time и changed-fields без полного приема. Snapshot и due — исторические данные визита; due TEXTYYYY-MM-DD/null, никогданеinstant.

Контрактные пределы:100позиций,10000quantity, category80/description500/attributes200/notes2000/query160,16KiBHTTP body, page20/max50/offset10000. DEVELOPMENT DEFAULT / OWNER REVIEW. [Подробный контракт](../02-Business-Workflows/ORDER_AND_ASSET_IMPLEMENTATION.md).

## Stage06 — фактические коммерческие поля (05.11.2026)

Текущий `orders.lifecycle` допускает Draft/Registered/Accepted; historical HandedOver fixture не означает команды выдачи. Accepted повышает version, сохраняет RS/intake/customer/contact/unit snapshots/registered_at. Новый pointer не добавляется в orders: единственный accepted snapshot связан через `commercial_acceptances.order_id` UNIQUE.

`service_catalog`: UUID/code/current version/creator/time, с deferred FK на `service_catalog_revisions(service_id,version)`. Редакции содержат name_de/name_ru, nullable descriptions, direction из5направлений ухода, units_json pair/piece, categories_json существующих intake categories, active/archived и actor/time. Текст/применимость прошлой редакции неизменяемы.

`tax_configuration_versions`: UUID/code/version/is_current/label/mode(vat|unsupported)/nullable rate_bps/reason/active/actor/time. VAT требует rate_bps0..10000. `service_price_versions`: UUID/service_id/kind/unit/version/is_current/amount_cents>0/basis NET|GROSS/currency EUR/tax_configuration_id/source_note/active/actor/time. Семьи taxcode и service+kind+unit имеют не более одной current revision.

`commercial_drafts`: UUID/order_id UNIQUE/version/creator/updater/times. `commercial_lines`: UUID/draft_id/order_id/order_item_id/service_id/service_version/source(catalog|manual|free)/nullable price_version_id/unit_price_cents/basis/tax_configuration_id/reason/authors/times. Quantity/unit не дублируются в SQL-строке: сервис выводит их из исходного order_items. UNIQUE(draft_id,order_item_id,service_id). Catalog может быть без цены как явно incomplete; free=0 и reason, manual>0 с reason; Reception не меняет manual/free.

`commercial_acceptances`: UUID/order_id UNIQUE/draft_id UNIQUE/draft_version/order_version/snapshot_json/recorded_at/by/agreement_method/party/basis. Snapshot schemaVersion1 содержит customer{id,kind,number,displayName}, items{id,orderId,category,description,unit,quantity,assetId,assetNumber,dueDate}, accepted lines DE/RU/source revisions/full scope/cents/basis/rate/net/tax/gross/assignment actor, calculation EUR/line-half-up-v1/tax groups и agreement{method,party,basis,confirmed,recordedAt,recordedBy}. Сторона согласования не равна actor; полный PII-профиль клиента не копируется.

`pricing_commands`: PK(actor_id,command_id), operation, required_permission, normalized payload_digest, минимальный result_json, completed/expires. Receipt содержит IDs/versions/replayed/alreadyAccepted, без party/body/snapshot;365d replay не продлевается и не чистится staffcleanup. `pricing_events`: UUID/nullable order/entity/actor/type/previous_version/version/time/changed_fields_json, без полного payload.

Пределы:500lines/order, code40/name160/description1000/reason1000/party200/query160/categories20; EUR cents≤Number.MAX_SAFE_INTEGER, BigInt intermediates, ratebps≤10000; inherited100items/qty10000/16KiB/pages20,max50,offset10000. ENGINEERING DEFAULT / OWNER REVIEW. [Полный контракт/арифметика/схема](../02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md).
