# Сохраняемая клиентская база — реализация Stage04

> Дополнение Stage05: к существующей клиентской карточке подключены постоянные черновики, зарегистрированные заказы и AS-история. Клиентский контракт сохраняется. [Контракт заказов и вещей](ORDER_AND_ASSET_IMPLEMENTATION.md).

4 ноября 2026 · ReSchuhe Studio OS · локальные development/test-наборы.

**Сервисный контур реализован. Итоговая приемка интерфейса и полный verify фиксируются отдельно в отчете Stage04. Настоящие клиентские данные не разрешены.** Параметры полей, доступа, глубины дерева, поиска и повторов ниже — **DEVELOPMENT DEFAULT / OWNER REVIEW**. Исторические предложения Stage01 не становятся утвержденными бизнес-политиками.

## 1. Законченный маршрут и границы

Вход сотрудника → серверный поиск → выбор существующей карточки либо создание B2C/B2B → commit SQLite → открытие постоянного номера → изменение с проверкой версии → повторное чтение. Организация может существовать без контактов, подразделений, телефона, email и адреса.

Реализован только клиентский справочник: B2C, B2B, контактные лица, небольшая иерархия подразделений, поиск, предупреждение о дублях, архив/восстановление, история и повторяемые команды. Заказы, Asset/WorkLot, услуги, цены, платежи, счета, PDF, почта, QR, импорт/экспорт, клиентский портал, merge и hard-delete не реализованы этим этапом. Доступ к карточке не подтверждает юридические реквизиты или готовность выставить счет.

Сохраняемые записи и прежний read-only DEMO — разные источники. UUID сохраняемого клиента не превращается в `demo-*` ID и не получает демонстрационные заказы. Клиентские команды не создают физические папки, фотографии, PDF или FileJob. Постоянный K/ORG остается основой будущей файловой связи; переименование не меняет идентичность.

## 2. Текущее состояние development и первый вход

Основное обновление `schema1 → schema2` выполнено после согласованной копии и проверенного изолированного восстановления. Артефакты: [online backup](../../05-Test-Reports/STAGE_04_ONLINE_BACKUP.json), [явное обновление](../../05-Test-Reports/STAGE_04_UPGRADE.json).

На момент этой проверки **уже существовала одна учетная запись сотрудника и `bootstrap_completed=1`**. Она, учетные данные, две строки ролей, язык и остальные восемь staff-таблиц сохранены. Агент не входил под владельцем и не создавал ему новый пароль. **Повторять bootstrap для открытия клиентской базы не нужно.** Исторический EXPECTS LOCAL SETUP из Stage03 не описывает это более позднее состояние.

Клиентов после обновления: **0**. Автоматического seed нет. Владелец использует существующий персональный вход; реальные роли определяют видимость и действия. Для справочника нужны Management или Reception. Admin без совмещения роли управляет сотрудниками, но не получает клиентов автоматически.

Если проверенный preview уже запущен, используется его фактический адрес из отчета. Для ручного запуска из Terminal:

```sh
cd ~/Desktop/ReSchuhe-Studio-OS/01-Application
fnm exec --using=24.19.0 npm run dev
```

Обычный адрес — `http://127.0.0.1:4317/login`; если выбран иной порт, используется точный адрес этого запуска. Не запускать второй preview поверх существующего. Для owner review создается только явно синтетическая карточка с префиксом TEST; она остается в сохраняемой development-базе до отдельного решения. Архив — обратимое скрытие, не удаление персональных данных.

## 3. Границы модулей

Все пути к коду ниже относительно `01-Application/`.

| Модуль | Ответственность |
| --- | --- |
| `src/customer-workspace/customer-contract.ts` | Клиентские DTO, поля команд, пределы, типы ошибок и минимальный результат commit. Без SQL и секретов. |
| `src/server/customer-workspace/customer-service.ts` | Авторизация в транзакции, поиск, номера, CAS, дубли, дети организации, архив, история и durable replay. |
| `customer-validation.ts` | Валидация исходных полей и отдельные поисковые представления. |
| `customer-repository.ts` | Параметризованный SQL, scoped lookup и явные безопасные DTO. |
| `schema.ts` | Чистая DDL миграции2; импорт не открывает DB и ничего не применяет. |
| `src/server/staff-access/staff-access-service.ts` | Существующая аутентификация и общий `authorizeInTransaction`; второй auth-service не создан. |
| `src/server/database/application-migrations.ts` | Общая упорядоченная цепочка миграций, metadata и совместимость. |
| `src/server/database/access-backup.ts` | SQLite online backup и проверка изолированного restore. |
| `src/server/customer-workspace-http/` | Runtime и transport parsing; не заменяют domain authorization. |
| `src/app/api/customer-workspace/[operation]/route.ts` | Закрытый POST API, Stage03 Host/Origin/CSRF и no-store. |

## 4. Schema2 и сохранность существующего входа

Миграция1 и ее checksum сохранены без изменений. Файл `migration-001-staff-access.ts` хранит замороженную первую миграцию; `access-migrations.ts` сохраняет совместимые имена вызовов, направляя их в общую цепочку.

У metadata схемы1 был `CHECK(schema_version=1)`. Миграция2 транзакционно создает замену только этого singleton, переносит dataset/environment/bootstrap/created_at, проверяет их сохранность, затем заменяет старый metadata-table. Сотрудники, пароли, роли, сессии и история не копируются и не сбрасываются. Это контролируемое расширение ограничения metadata, не reset рабочей DB. Dataset marker, ID и формат1 не меняются.

Добавлены ровно восемь таблиц:

| Таблица | Назначение |
| --- | --- |
| `customer_accounts` | UUID, неизменяемый B2C/B2B, постоянный номер, status/version, текущие общие контакты/адрес, поисковые ключи, даты и сотрудники. |
| `private_customers` | Соответствующие B2C-данные1:1: display name и необязательные имя/фамилия. |
| `organizations` | Соответствующие B2B-данные1:1: название, optional legal/trading name и nullable primary-contact pointer. |
| `organization_contacts` | Контакт одной организации, optional unit, описание роли, собственный status/version и контактные способы. |
| `organization_units` | Подразделение одной организации, optional parent, собственный status/version. |
| `customer_sequences` | Независимые постоянные K/ORG-счетчики. |
| `customer_commands` | Actor+command key, operation, digest, минимальная квитанция и срок гарантированного повтора. |
| `customer_events` | История изменения без полных прежних телефонов/адресов и payload. |

Вместе с десятью таблицами Stage03 это18 таблиц; остальные предложенные сущности Stage01 не внедрены. Один текущий адрес представлен nullable-колонками общего аккаунта, не отдельной конкурирующей моделью Address/BillingProfile.

STRICT, FK, CHECK, UNIQUE и триггеры защищают идентичность, принадлежность и основные инварианты. Internal own-ID pointers и deferred FK требуют ровно один соответствующий subtype к COMMIT. Composite FK запрещают parent/unit/contact чужой организации. Primary pointer может ссылаться только на активный контакт той же организации. БД запрещает self/cycle и изменение kind/UUID/номера/child organization.

Обычный runtime требует актуальную schema2. Известная schema1 читается только явными upgrade/backup-путями; старый runtime отказывает на более новой схеме. Проверяются ledger checksum и ожидаемый набор объектов. Отсутствующая, поврежденная, неизвестная или несовместимая DB не заменяется новой. Build, import, GET и render не запускают migration/bootstrap/seed.

## 5. Поля и отсутствие фиктивных значений

Обязателен только понятный непустой `displayName`; для подразделения — `name`. Тип аккаунта неизменяем. Внутренний ID — UUIDv4, отдельный от номера. Время — UTC milliseconds; пользовательское представление использует Europe/Berlin. Автор определяется действующей сессией.

| Поле | Максимум Unicode code points / правило |
| --- | --- |
| Display name, organization name, legal/trading name, unit name |200 |
| First/last name |100; фамилия не обязательна |
| Phone |80; строка, минимум3 десятичные цифры при наличии |
| Email |254; ограниченная локальная проверка формы, без сетевого подтверждения |
| Role label |160; описание, не полномочие получить вещи/финансовые данные |
| Street, address extra |160 |
| House number, postal code |32; строки, ведущие нули сохраняются |
| City |120 |
| Country code |2 ASCII-буквы, верхний регистр; это формат, не подтверждение страны/адреса |
| Search query |160 |

Необязательное пустое значение становится NULL. Управляющие символы, некорректные Unicode surrogate и превышение длины отклоняются; скрытого обрезания нет. Имя не приводится к ASCII и не транслитерируется. Отображение телефона/email сохраняет исходное оформление отдельно от search key; телефон не преобразуется в число. Код страны не придумывается. Дата рождения, паспорт, налоговые/банковские реквизиты и юридическая валидация отсутствуют.

При создании omitted optional field становится NULL. **Update — PATCH:** omitted сохраняет прежнее, explicit NULL очищает. Частичный address меняет только переданные поля; `address:null` очищает текущий адрес. Пустой PATCH без business field отклоняется. UI может отправлять полную форму; транспорт и сервис не требуют забыть старые данные при name-only update.

## 6. Поиск и возможные дубли

Поиск выполняет сервер, не загружая всю базу для browser filtering. Query передается в POST body; имя/email/телефон не используются как постоянный URL-параметр или browser storage. Sort — allowlist: `number-asc`, `number-desc`, `name-asc`, `updated-desc`; tie-breaker — UUID. Номер сортируется с учетом длины, поэтому семизначный счетчик не оказывается перед шестизначным по ошибке.

Страница по умолчанию20, максимум50; offset0…10000. Ответ содержит `hasMore` только для доступной следующей страницы, не неограниченную выгрузку. Если совпадения еще есть, но следующий offset превысил предел, `limitReached:true` предлагает уточнить поиск вместо недопустимого перехода. Child lists и история тоже пагинируются. Scoped `contact`/`unit` lookup позволяет открыть текущую связь за пределами первой страницы.

Search key: NFKD, удаление combining marks, Unicode lower-case, явное `ß→ss`, сворачивание пробелов. Поэтому проверены Müller/müller/MÜLLER/Muller и кириллический регистр; `Ё→е` — часть выбранного accent-folding. Mueller-транслитерация не добавлена. Это правило поиска, не доказательство одинакового человека. Исходное имя не заменяется key. `name_sort` хранит primary name, `name_search` также включает optional first/last или legal/trading aliases.

Phone key собирает десятичные цифры без предположения о стране; email key использует отдельное нормализованное поисковое представление. У B2B поиск может находить организацию по ее активному контакту. Нормализованные phone/email не UNIQUE.

Duplicate lookup возвращает максимум10 кандидатов и причины name/phone/email. Совпадение — предупреждение. Сотрудник может открыть существующую карточку либо осознанно создать отдельную. Create и изменение идентифицирующих полей дополнительно проверяют кандидатов на сервере; без явного `allowPossibleDuplicate:true` возвращается `DUPLICATE_REVIEW_REQUIRED`. Неуспешная предупрежденная команда еще не получила номер/receipt. Автоматического или ручного merge нет.

## 7. Номера, commit и повтор неизвестного результата

K и ORG — отдельные постоянные последовательности, без годового reset. Шесть цифр — минимальная ширина. Форма/валидация номер не расходуют. `BEGIN IMMEDIATE` включает счетчик, аккаунт/subtype, обязательное событие и receipt одной командой. При отказе audit вся запись откатывается.

Каждая mutation требует UUID command ID. Уникальность — **actor+command ID**, operation включена в fingerprint; повтор ключа для другой операции или другого нормализованного содержания отклоняется. Две разные команды могут создать разные намеренно отдельные карточки.

В `customer_commands` нет полной клиентской формы или прежнего DTO. Receipt содержит только command/operation, account/entity ID, kind/номер, committed entity/account version и `replayed`. Повтор сначала проверяет текущую сессию/permission и scoped ownership. Он возвращает первоначальную квитанцию до сравнения старой expectedVersion с новым состоянием; затем клиент отдельно читает текущую карточку. Receipt строится по allowlist полей, не произвольным JSON spread.

Гарантия повтора — **365 дней от commit**. После срока известный key дает `COMMAND_EXPIRED` и никогда не становится новым create. Минимальный key/hash/result tombstone автоматически не удаляется. Это не утверждение правового срока хранения клиента: отдельная retention/deletion процедура еще не реализована. Auth TTL30/90 дней не применяется к customer ledger/history.

Fingerprint PATCH учитывает присутствие переданных полей до чтения текущей карточки. Более позднее редактирование не меняет исходный digest команды. При разрыве ответа после возможного commit результат неизвестен: сохраняется тот же ID и payload для безопасного повтора либо выполняется проверка результата. Нельзя автоматически создавать новый ID и объявлять «не сохранено» без доказательства.

## 8. Контакты, подразделения и версии

Каждая child mutation требует `expectedAccountVersion`; update/archive child дополнительно требует ее собственную `expectedVersion`. Любая child mutation повышает CustomerAccount.version. Старая форма родителя/соседнего контакта получает конфликт, а не молча затирает новое состояние.

Основной контакт выбирается явно, даже если он первый. В organization хранится единственный nullable pointer. Переключение primary атомарно; архив primary сначала очищает pointer, не назначая замену. Restore контакта не делает его primary автоматически.

Подразделение имеет parent только своей организации. SQL предотвращает цикл, сервис внутри write transaction проверяет self/ownership/цикл и ограничивает глубину8. Перемещение поддерева учитывает его оставшуюся глубину. Новая привязка к архивному/неэффективному unit запрещена; существующая историческая связь читается и может сохраняться при другом редактировании.

Контакт — отдельный человек организации: его effective activity зависит от собственной активности и организации, **не от активности логического отдела**. Unit effective activity учитывает собственный status, предков и организацию. Поэтому архив отдела не архивирует людей автоматически.

Архив организации сохраняет ID, номер, primary designation, контакты и units; собственные child statuses не переписываются. После restore ранее отдельно архивированный unit/contact остается архивным. Обычное редактирование архивной записи требует сначала явного restore уполномоченным сотрудником. Архив не означает удаление ПД, а role label — право выдачи или billing access.

## 9. Permissions и HTTP

| Permission | Management | Reception | Admin без совмещения | ProcessingEmployee |
| --- | --- | --- | --- | --- |
| `customers:read/create/update` | Да | Да | Нет | Нет |
| `customers:archive` | Да | Нет | Нет | Нет |
| `organizations:read/create/update` | Да | Да | Нет | Нет |
| `organizations:archive` | Да | Нет | Нет | Нет |

Роли складываются. Contacts/units используют соответствующее organizations permission. Read включает разрешенные scoped history/duplicate/child reads; archive включает restore. Workspace permission Stage03 не заменяет business permission. Это development policy, не жесткая защита от доверенного Admin, который вправе явно менять роли.

Все клиентские операции: **POST `/api/customer-workspace/{operation}`**. Чтение: `search`, `get`, `duplicates`, `history`, `contacts`, `contact`, `units`, `unit`. Изменение: `create-private`, `create-organization`, `update-private`, `update-organization`, `archive-account`, `create-contact`, `update-contact`, `archive-contact`, `create-unit`, `update-unit`, `archive-unit`. GET отвечает405.

Успех: `{ok:true,data:DTO}`; ошибка: `{ok:false,error:code}`. Тела JSON ограничены16KiB, верхние ключи клиентского API —16, ввод по allowlist. Host/Origin, Fetch Metadata, session-bound CSRF, HttpOnly/Secure/SameSite cookie и private no-store сохранены. Поиск тоже требует текущую сессию и CSRF. Каждая read/write операция повторно авторизуется в своей SQLite-транзакции через прежний staff guard; guard не принимает внешние actor/role и требует активную transaction. Ошибки не раскрывают путь, SQL или чужой объект через exception text.

## 10. Обслуживание и доказательства

Явное обновление — `customers:upgrade` из `01-Application/` под Node24.19.0. До него останавливается только подтвержденный принадлежащий проекту preview; скрипт не убивает процессы по порту, не запускает bootstrap и не меняет чужие наборы. Он проверяет development marker/location, делает согласованный online backup, проверяет изолированное restore, мигрирует до2 и сравнивает staff/metadata/marker/migration1 до и после. Повтор готовой миграции сохраняет записи.

Не копировать отдельно live `.sqlite`, не удалять WAL/SHM руками и не переименовывать marker ради обхода. Обычные соединения сохраняют WAL/FULL, FK, busy timeout и приватные права. Same-Mac backup страхует миграцию, а не заменяет независимое аварийное восстановление.

**Фактически выполнено на текущем этапе документации:**54 native service/staff checks PASS в адресных прогонах (27 customer +27 staff);55 storage/upgrade/legacy SQLite checks PASS; адресный ESLint backend PASS. Проверены реальные временные SQLite и отдельные Node-процессы для счетчиков/replay/reparent, PATCH, конфликты, архив, роли, rollback и Unicode. Fault injection использует TEMP trigger после проверенного writer-open, сохраняя strict schema guard. Основные backup/upgrade подтверждены указанными JSON-артефактами.

Полный verify, HTTP/browser suites, реальный backend restart, скриншоты и визуальное owner review фиксируются по завершении отдельным отчетом; наличие этого руководства не объявляет их PASS. Chromium/WebKit не равны ручной проверке Safari, text scaling не равен browser zoom. Допуск к настоящим данным, media backup, external encryption, .app, SSD, recovery доступа, merge/deletion и следующие бизнес-модули остаются вне этапа.

[Словарь](../01-System-Architecture/DATA_DICTIONARY.md) · [модель](../01-System-Architecture/DOMAIN_MODEL.md) · [SQLite](../01-System-Architecture/DATABASE_ARCHITECTURE.md) · [Staff Access](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md) · [B2C](B2C_CUSTOMER_WORKFLOW.md) · [B2B](B2B_ORGANIZATION_WORKFLOW.md).
