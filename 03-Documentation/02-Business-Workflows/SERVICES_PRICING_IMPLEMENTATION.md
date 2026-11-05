# Услуги, стоимость заказа и фиксация согласования — Stage06

05.11.2026 · PROMPT007 · синтетические development-данные. Финальные проверки и статус: [STAGE_06_SERVICES_PRICING_REPORT](../../05-Test-Reports/STAGE_06_SERVICES_PRICING_REPORT.md). Этот документ описывает реализацию; сам по себе он не подтверждает прохождение gate или допуск настоящих клиентов.

## Рабочий маршрут

Registered с неизменным составом и RS/AS → отдельный сохраняемый коммерческий проект → услуги на исходных позициях → точный расчет → актуальный серверный review → явная запись сотрудником факта согласования → один первый Accepted → повторное чтение после перезапуска.

Registered сохраняет значение внутренней регистрации Stage05. Accepted фиксирует выбранные коммерческие условия и внесенный сотрудником факт. Это не подпись клиента в приложении, не проверка полномочий собеседника, не юридическое заключение о договоре, не оплата, счет, обработка, QC, готовность или выдача. E-Kasse остается независимой. Страница счетов и коммуникации остается planned; стоимость заказа не переносится в dashboard как выручка.

Каталог доступен из существующих настроек по `/settings/services`, проект условий — в существующей карточке заказа «Leistungen & Preise / Услуги и стоимость». Отдельной CRM, новой основной секции sidebar и второго auth/storage-модуля нет. Основная база не засеивается каталогом, ставками, тарифами или заказами. Только Management явно создает TEST-настройки; принятый реальный прайс и налоговый профиль этим этапом не установлены.

## Границы модулей

| Путь внутри `01-Application/` | Ответственность |
| --- | --- |
| `src/service-pricing/pricing-contract.ts` | Общие DTO, команды, ошибки, пределы, версия политики; без SQL/fs/секретов. |
| `src/service-pricing/money-calculation.ts` | Чистый парсер и калькулятор целых центов. Сервер использует его как источник итогов. |
| `src/service-pricing/*workspace*`, редакторы и presentation | Каталог, строки, review, Accepted и actor-bound RAM; только guarded HTTP. |
| `src/server/service-pricing/pricing-service.ts` | Небольшой фасад `createOrderPricing`; auth/permissions, ownership, версии, review, атомарные команды и повтор. |
| `src/server/service-pricing/pricing-repository.ts` / `pricing-validation.ts` | Параметризованный SQL, safe DTO и нормализация валидированного ввода. |
| `src/server/service-pricing/schema.ts` | Чистая DDL migration4, без открытия хранилища при import. |
| `src/server/service-pricing-http/*` и `src/app/api/service-pricing/[operation]/route.ts` | Строгий транспорт, существующий staff session/CSRF guard, allowlist операций, no-store. |
| `src/server/database/application-migrations.ts` | Общая цепочка схем, контролируемый rebuild и compatibility guards. |
| `scripts/upgrade-services-pricing.ts` | Явный development-only backup → isolated restore → upgrade; не ежедневный пользовательский маршрут. |

Проверяемые слои остаются отдельными: чистая арифметика; настоящий SQLite с синтетическими наборами и fault injection; реальные HTTP; работающий UI в Chromium/WebKit; настоящий stop/start процесса. Точные результаты и отличия этих доказательств приведены в отчете.

## Каталог и источники

Услуга имеет неизменные UUID/code, указатель текущей version и append-only редакции: названия DE/RU, ограниченные описания, направление `cleaning`, `care`, `drying`, `disinfection` или `protection`, единицы `pair`/`piece`, существующие категории и `active`/`archived`. Пустой список категорий означает применимость ко всем существующим категориям; непустой список сравнивается с исходной intake category. Отдельная классификация изделий не вводится. Техническая применимость не доказывает безопасность обработки материала.

Цена — самостоятельная редакция для `(service, B2C|B2B, pair|piece)`: положительные EUR cents, явная основа NET/GROSS, выбранная версия расчетной конфигурации, source note, active и автор/время. `expectedVersion=0` означает первое предложение этой семьи; новая публикация требует текущую family version. Переключение current происходит в транзакции; partial UNIQUE не допускает двух current. Прошлая сумма не изменяется. Деактивация также оформляется редакцией, история читается отдельно.

Расчетная конфигурация имеет стабильный code, версии, `current`, label/reason, active и режим: поддерживаемый `vat` с явно заданными integer basis points либо `unsupported`. Ставка 0 допустима только как явно введенная числовая настройка. Пустая ставка не равна 0; никакого автоматического 19%, 7%, освобождения или Kleinunternehmer нет. Настройка `unsupported` может быть сохранена, но не дает Accepted. Это тестовые инженерные параметры, не утверждение налоговой применимости.

Каталог может содержать услугу без цены. Это неполная настройка, а не бесплатное предложение. Текст «включена сушка» описывает содержимое одной начисляемой услуги; дополнительные строки автоматически не появляются. Рекурсивных пакетов, расписаний будущих цен, акций, договорных прайсов организаций и скидочного движка нет.

## Scope и сохраняемый проект

Один `commercial_draft` относится к одному Registered order, отдельно от его intake Draft. Создание проекта не возвращает заказ в Draft, не меняет RS/AS, клиентскую сторону, сроки или приемные snapshots. Строки изменяются небольшими командами с `expectedVersion`; каждая повышает общую version проекта. Нет last-write-wins и автоматического слияния чужого ввода.

Строка связана с исходным неизменяемым `OrderItem` и покрывает весь его зарегистрированный объем. Сервер выводит unit/quantity из приема; браузер не передает собственный quantity. Индивидуальная позиция дает quantity1, группа — полное количество с той же единицей. WorkLot и число его будущих потомков не являются ценовым источником. `UNIQUE(draft_id, order_item_id, service_id)` запрещает случайное повторное начисление той же услуги даже другой командой. Для каждой позиции до Accepted нужна хотя бы одна полноценная строка. Разные дополнительные услуги допустимы; исключить часть анонимной группы или скрыть разные условия в одной цене нельзя.

Заказ 5 индивидуальных пар + группа25 остается 30 парами независимо от числа услуг. Pair/piece не складываются в один физический счетчик. Другой заказ20 того же ORG имеет отдельные строки и условия.

Каталожная строка сохраняет версии услуги/цены/расчетной конфигурации. Обновление источника не пересчитывает ее молча: старая сумма остается видимой с предупреждением. Явное обновление выбирает актуальную версию и требует нового review. Неполный проект разрешено сохранить и открыть снова; итог не подменяется нулем. Если хотя бы одна необходимая сумма/конфигурация отсутствует или режим не поддержан, `calculation=null` и Accepted блокируется. Для stale, но известных условий прежний расчет может отображаться с предупреждением; согласование заблокировано.

Management может заменить источник строки на `manual` или явно `free` с обязательными основанием, автором и точной суммой. Это назначение только данному заказу; общий прайс не меняется. Бесплатность требует source `free` и сумму0. Manual положительный; пустой ввод остается ошибкой. Изменение основы NET/GROSS очищает прежний ввод суммы; изменение сохраненной основы дополнительно требует явного `basisChangeConfirmed`. Одинаковые цифры не переосмысливаются молча.

## Денежная политика `line-half-up-v1`

EUR хранится в целых центах `0..Number.MAX_SAFE_INTEGER`, без REAL, `parseFloat*100` и промежуточной float-арифметики. Умножение и деление выполняются BigInt; каждое сериализуемое значение и сумма проверяются на safe integer. SQLite INTEGER допускает больший диапазон, но контракт с JavaScript намеренно уже. Причина отказа от binary float описана в [SQLite Floating Point Numbers](https://www.sqlite.org/floatingpoint.html).

Парсер принимает неотрицательную денежную строку с запятой либо точкой и не более двух знаков после разделителя. Разделители тысяч и неоднозначные форматы не угадываются. Отрицательные значения, exponent, NaN, Infinity, лишние дробные центы и переполнение отклоняются; неправильный исходный текст остается в поле для исправления. Интерфейс форматирует итог как целую и дробную части, не делит большие cents на float100. DE/RU меняет отображение, не сохраненные центы или raw input.

Для каждой строки база `B = quantity × unitPriceCents`; `r` — ставка в basis points:

- NET: `net=B`, `tax=roundHalfUp(B×r/10000)`, `gross=net+tax`.
- GROSS: `gross=B`, `tax=roundHalfUp(B×r/(10000+r))`, `net=gross−tax`.
- Для неотрицательных рациональных значений половина цента округляется вверх. Сумма заказа и tax groups — суммы окончательных строк. Группа не пересчитывается из предварительно округленного net одной единицы.

Независимые синтетические fixtures, не тариф/ставка бизнеса:

| Вход | Net | Tax | Gross |
| --- | ---: | ---: | ---: |
| 30 ×19,99 EUR GROSS, TEST19% | 503,95 | 95,75 | 599,70 |
| 30 ×19,99 EUR NET, TEST19% | 599,70 | 113,94 | 713,64 |

`net+tax=gross` сохраняется для строки, tax group и заказа. В Accepted записываются policy version, исходные cents/basis/quantity/rate и результаты. Это ENGINEERING DEFAULT / OWNER REVIEW; совместимость с будущими счетами, E-Kasse и налоговым учетом требует отдельной проверки. Прежний принятый снимок ради будущего алгоритма не пересчитывается.

## Review и атомарный Accepted

Review строится сервером, включает order/draft versions, текущие версии и current/active состояния использованных service/price/tax, версию калькулятора и digest. Сторона/описания/сроки берутся из frozen Stage05 intake, а не из переименованной живой карточки. UI показывает области, единицы, источники, basis, налог и net/gross отдельно. Значимое изменение после просмотра делает review непригодным.

Форма согласования изначально пустая, checkbox не отмечен. Сотрудник выбирает `in_person`, `phone` или `external`, указывает другую сторону и минимальное основание, явно подтверждает внесенный факт. Actor и recordedAt задаются сервером. «External» не означает отправку письма приложением; role label контакта не подтверждает право согласовать договор.

Один короткий `BEGIN IMMEDIATE` повторно проверяет актуальные session/permissions, порядок владения IDs, ожидаемые версии, lifecycle, review digest, актуальность источников, полное покрытие приема и серверную арифметику. Затем одной атомарной командой записывает `commercial_acceptances`, неизменяемый снимок, Registered→Accepted с повышением order version, event и минимальную receipt. Файлов, PDF и сетевых отправок внутри транзакции нет. FULL/BUSY/audit/constraint failure откатывают весь набор. Модель короткой write transaction соответствует [SQLite Transactions](https://www.sqlite.org/lang_transaction.html).

Снимок содержит только необходимые frozen customer `{id,kind,number,displayName}`, исходные item `{id,orderId,category,description,unit,quantity,assetId,assetNumber,dueDate}`, имена DE/RU и версии услуг/источников, full scope, cents/basis/rate, строки/итоги/политику и факт сотрудника. Полная PII-карточка организации не копируется. Уже Accepted читается независимо от текущих названий/цен/ставок.

На order/draft допускается один первый Accepted. После него редактирование проекта, удаление строк, второе согласование, разблокировка или тихая корректировка не предоставляются. Дальнейшие revisions/cancellation — будущие отдельные команды. Коммерческий переход не запускает WorkLot processing и не освобождает active AS.

## Идемпотентность и права

Команда хранит actor + UUID commandId + operation/normalized payload fingerprint + expected versions. Receipt содержит только минимальные идентификаторы/версии, без полного тела, party text и snapshot. Exact replay возвращает исходный результат после свежей авторизации, не повторяет запись. Другой payload с прежним key конфликтует; известный истекший key после365дней отказывает, не становится новой командой. `required_permission` фиксирует исходное полномочие, в том числе override, даже если строка позже обновлена или удалена. Auth cleanup не удаляет бизнес-команды.

Разные command IDs/actors на уже принятый проект возвращают ссылку на единственный Accepted, без второго снимка/события. Старый register replay Stage05 возвращает историческую Registered receipt; текущий order остается Accepted, counters/holds/intake не меняются. Active AS остается занят; новый прием этой вещи блокируется.

| Действие | Management | Reception | Admin-only / ProcessingEmployee |
| --- | --- | --- | --- |
| Прочитать доступный каталог и проект/Accepted | Да | Да | Нет |
| Управлять услугами/ценами/расчетной конфигурацией и читать их историю | Да | Нет | Нет |
| Создать проект, добавить опубликованную услугу, обновить/удалить каталожную строку | Да | Да | Нет |
| Назначить/изменить manual/free с основанием | Да | Нет | Нет |
| Редактировать, удалить или обновить уже назначенную manual/free строку | Да | Нет; защищенное чтение | Нет |
| Добавить другую каталожную строку, review и принять неизмененную Management-строку | Да | Да, если все условия актуальны/полны | Нет |

Конкретные permissions: `catalog:read/manage`, `pricing:read/write/override/accept`. Role union остается явным; технический Admin не получает бизнес-данные автоматически. Fresh permissions/ownership проверяются внутри сервиса на том же соединении, включая replay, поиск и nested IDs. Это DEVELOPMENT DEFAULT / OWNER REVIEW. Принцип проверки каждой операции, а не только видимости меню: [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

Все18операций API — POST, в том числе search/history/review. Используются прежние exact Host/Origin, session/CSRF guard, JSON allowlists, SQL parameters и16KiB body budget. UUID/enum/array/string bounds и пагинация проверяются до операции. Ответы private no-store; ошибки возвращают безопасный code, не SQL/path/exception. Общедоступного pricing endpoint нет.

## RAM, восстановление и приватность

Несохраненная форма находится в памяти текущего actor-context; сохраненный проект — SQLite. Обычный переход, Back, DE/RU и неизвестный результат не пересоздают commandId/body. Pending/unknown команды доступны через общий recovery даже после remount; discard удаляет только несохраненный ввод, а не уже отправленную неизвестную команду. Сохраненный проект переживает restart, RAM — нет.

Непрозрачный отказ транспорта при чтении бизнес-данных или проверке access session скрывает private DOM до validated GET о том же context/employee; RAM и точные команды сохраняются. Непрозрачный отказ записи или некорректная квитанция сами по себе не запускают общую блокировку: действие остается unknown, исходные commandId/body и ввод сохранены, точный retry виден в интерфейсе. Последующий отказ чтения/проверки сеанса может отдельно скрыть DOM. Logout/revoke/different actor/expiry и подтвержденный storage/schema/permission failure очищают приватные формы, списки, errors, commands и соседние customer/order/pricing providers немедленно. Старые ответы прерываются либо отбрасываются; анимация сброс не задерживает.

Явный выход без связи сразу очищает бизнес-RAM. Минимальное намерение завершить logout остается только в volatile access provider и требует подтвержденного server revoke при восстановлении. Между вкладками передается только logout intent с непрозрачным contextId; совпавшая вкладка удерживает собственные данные проверки выхода до очистки, другой контекст этот старый intent игнорирует. Новый вход не восстанавливает прежние команды. CSRF/PII в BroadcastChannel не передаются.

Нет PII/query/цен/форм/commands в URL, localStorage или sessionStorage. Только прежнее несекретное pre-login предпочтение языка может храниться в браузере. DEMO использует отдельный read-only источник и не получает pricing write adapter.

## UI, motion и пределы

Сохранены Onest, действующие цвета/контролы и [Motion Foundation](../03-Design-System/MOTION_FOUNDATION.md). Строки, поля и суммы устойчивы; нет rolling totals, fade текста или ожидания animationend перед commit. Успех показывается после подтвержденного серверного результата. Reduced motion оставляет статический итог; security reset удаляет private DOM без exit-анимации.

UI различает: нет настройки/проекта; неполный сохраненный проект; stale; готово к review; подтверждение выполняется; неизвестный результат; конфликт; Accepted с честной подписью о сотруднике. Ошибки связаны с полями. Смена языка сохраняет raw input/IDs/суммы, возврат из заказа — исходный customer/organization контекст, включая mixed customer list. Локальный ввод не уничтожается конфликтом; review блокирует параллельную правку скрытых форм.

Пределы — ENGINEERING DEFAULT / OWNER REVIEW:500 commercial lines на order;100 intake items/quantity≤10000 из Stage05; page20/max50/offset≤10000; code40/name160/description1000/reason1000/party200/query160/categories≤20; currency EUR; rate0..10000bps; replay365дней; HTTP16KiB. Настоящий browser zoom, ручной Safari/VoiceOver, другой Mac и визуальная приемка владельцем отдельно от автоматизированных Chromium/WebKit/text scaling/Axe.

## Schema4 и сохранение основной базы

Одна прежняя SQLite получает девять таблиц, всего35:

| Таблица | Назначение |
| --- | --- |
| `service_catalog` | Стабильная identity/code и pointer текущей revision. |
| `service_catalog_revisions` | Append-only текст/применимость/status услуги. |
| `tax_configuration_versions` | Версии явно заданных TEST-параметров расчета. |
| `service_price_versions` | Append-only семьи B2C/B2B+unit, amount/basis/source/tax version. |
| `commercial_drafts` | Один версионируемый проект Registered order. |
| `commercial_lines` | Полный scope исходной позиции, pinned sources или manual/free. |
| `commercial_acceptances` | Один immutable snapshot/fact на order/draft. |
| `pricing_commands` | Actor-scoped fingerprint/required permission/minimal receipt/replay expiry. |
| `pricing_events` | Обязательные события/версии/changed fields без полных форм. |

Migration1–3 SQL/checksums неизменны. Migration4 checksum `c7156e9f1b19112e40ba9aab3fcfc6a84ff8f3efb4ac4b76d7a874499ddd8350`. Runtime требует4, явный backup/upgrade распознает проверенные прежние схемы. Нового `pricing.sqlite` нет.

Для добавления Accepted в CHECK существующей `orders` используется рекомендованная контролируемая последовательность [SQLite Making Other Kinds Of Table Schema Changes](https://www.sqlite.org/lang_altertable.html#otheralter): на принадлежащем maintenance-соединении foreign_keys выключается до BEGIN IMMEDIATE; создается `orders_next`, копируются все прежние columns/rows, заменяется старая таблица, восстанавливаются зависимые indexes/triggers, выполняется foreign_key_check до COMMIT; foreign_keys включается в finally. Прежняя таблица сначала не переименовывается в temp, writable_schema не используется, целостность не отключается постоянно. Для Registered→Accepted guards дополнительно требуют неизменный intake/RS и действительный snapshot. WorkLots/active holds и старые Draft/Registered не превращаются в Accepted миграцией.

Main schema3→4 выполнена явно после readonly baseline, согласованного online backup с WAL и проверенного isolated restore. На момент обслуживания owned preview отсутствовал. Maintenance CLI создала еще один backup/restore, сохранила count+digest всех26прежних таблиц, metadata identity/bootstrap и ledger1–3; integrity ok/FK0. Повтор4→4 existing сохранил35таблиц. Девять новых pricing tables main пусты; owner/password/roles/dataset/bootstrap не пересоздавались. Доказательства: [baseline](../../05-Test-Reports/STAGE_06_BASELINE.json), [backup](../../05-Test-Reports/STAGE_06_PRE_MAINTENANCE_BACKUP.json), [upgrade](../../05-Test-Reports/STAGE_06_MAIN_UPGRADE.json), [повтор](../../05-Test-Reports/STAGE_06_MAIN_UPGRADE_REPEAT.json).

Backup использует согласованный [SQLite Online Backup API](https://www.sqlite.org/backup.html), WAL/SHM вручную не удаляются. Missing/corrupt/unknown/production dataset не заменяется пустым; test→main guard остается. GET/import/render/build не открывают write migration/seed. Backup на том же Mac страхует обслуживание, но не является независимым production recovery.

## Что остается отдельной работой

OWNER REVIEW: действующие услуги/тарифы, налоговая применимость/профиль, округление и совместимость с E-Kasse/будущим invoice, допустимые доказательства/полномочия согласования, concrete permissions/limits/retention и визуальная приемка. Нет независимой security audit или бухгалтерской/налоговой сертификации.

Не реализованы обработка/назначения/QC, split/merge/частичная выдача, снятие active AS, изменение intake после регистрации, Accepted correction/новая договорная revision/cancellation, оплаты/возвраты/скидки, Rechnungen/E-Rechnung, PDF/почта/фото/файлы/QR, портал, SSD, .app, LAN/cloud. Новое задание требуется до начала любого следующего этапа.
