# Stage 06 — Services, Order Pricing & Commercial Acceptance

05.11.2026 · PROMPT007 · **STAGE 06 — READY FOR OWNER REVIEW**. Финальный verify-02 завершен с exit0. Это локальная development-версия для приемки владельцем, не допуск к реальным клиентским данным.

## Результат и границы

Реализован маршрут Registered → сохраненный коммерческий Draft → услуги на полную исходную позицию заказа → серверный расчет → review → явная фиксация сотрудником факта согласования → один неизменяемый Accepted → повторное открытие после перезапуска.

Каталог находится в «Настройки → Каталог услуг» (`/settings/services`), без нового главного раздела. Услуги имеют DE/RU, постоянный код/UUID, направление ухода и append-only версии. Цены разделены по B2C/B2B и pair/piece, содержат EUR, явную базу NET/GROSS, расчетную конфигурацию и основание. История версий сохраняется; две текущие версии одной семьи запрещены. Пакет описывает включенные действия без автоматического повторного начисления. Ремонт и новые таксономии не добавлялись.

Нет автоматического каталога, нулевой подстановки неизвестной цены или налоговой ставки. Неполные условия можно сохранить; Accepted для них закрыт. Основной development-набор не засевался. Все данные проверок — синтетические TEST в отдельных физических test roots. Новых зависимостей нет, lockfile не менялся.

Accepted фиксирует **запись сотрудника**, а не подпись клиента и не юридическую доказанность согласия. Метод, внешняя сторона, основание и отдельное подтверждение изначально пусты. Сервер записывает сотрудника и время фиксации. Этот статус не подтверждает оплату, счет, обработку, выдачу или освобождение AS. Коррекции/повторный Accepted, обработка/QC/split/merge/выдача, фото/файлы/PDF/почта, invoices/payments, портал, .app, SSD и сетевой сервер не реализованы. Реальные клиентские данные не допущены.

## Архитектура и деньги

Контракт и чистая арифметика: `01-Application/src/service-pricing/pricing-contract.ts`, `money-calculation.ts`. Серверная граница: `src/server/service-pricing/`, guarded HTTP: `src/server/service-pricing-http/` и `src/app/api/service-pricing/[operation]/route.ts`. UI: `src/service-pricing/`, существующие order/customer providers, staff access и shell. Подробности — [руководство реализации](../03-Documentation/02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md).

Политика `line-half-up-v1`: вход парсится как строка с запятой либо точкой, без группировки, экспонент и дробных центов. Хранение — целые центы в безопасном диапазоне JS, промежуточные произведения/деление — BigInt. Округление половины цента вверх на полной строке; итог и налоговые группы — сумма окончательных строк. NET: налог = round(net × rate / 10000), gross = net + tax. GROSS: налог = round(gross × rate / (10000 + rate)), net = gross − tax. Отображение не делит большой integer на 100 через floating point; применяет точные целую/дробную части и Intl grouping.

Независимые TEST fixtures для 30 × 19,99 EUR и явно введенных 19 %:

| База | Net | Tax | Gross |
| --- | ---: | ---: | ---: |
| GROSS | 503,95 | 95,75 | 599,70 |
| NET | 599,70 | 113,94 | 713,64 |

Это инженерные примеры, а не подтвержденные тарифы/налоговый режим ReSchuhe. `vat` поддерживает явную ставку 0..100 %; `unsupported` сохраняется как конфигурация, но блокирует Accepted. B2C/B2B не выбирает ставку. Нельзя молча считать exemption/Kleinunternehmer или missing равным нулю. Смена NET/GROSS очищает ввод и требует отдельного подтверждения при замене прежней базы.

SQLite предупреждает о неточности binary floating point, поэтому деньги не рассчитываются через SQL REAL. [SQLite floating point](https://www.sqlite.org/floatingpoint.html). Атомарность изменений основана на короткой IMMEDIATE-транзакции. [SQLite transactions](https://www.sqlite.org/lang_transaction.html).

Количество берется сервером из **полного исходного OrderItem**, не из HTTP и не из листьев WorkLot; зафиксированные позиции/даты/RS/AS не меняются. Один service на одну позицию в одном Draft — один раз. Дополнительные услуги не увеличивают количество вещей. Проверяется полный охват всех исходных позиций, до 100 позиций / 500 коммерческих строк / quantity 10000. Pages default20 / max50 / offset10000; HTTP 16 KiB. Это ENGINEERING DEFAULT / OWNER REVIEW.

## Права, версии и неизменяемость

| Роль | Каталог/цены | Коммерческие условия |
| --- | --- | --- |
| Management | Чтение, история, новые версии | Создание/изменение/review/accept; manual/free с обязательным основанием |
| Reception | Рабочее чтение, без управления и общей истории | Обычные строки, review/accept; manual/free read-only: нельзя заменить, обновить или удалить |
| Admin без Management | Нет общего доступа | Нет общего доступа |
| ProcessingEmployee | Нет общего доступа | Нет общего доступа |

Admin+Management существующего владельца сохраняет обе роли. Reception может принять неизмененные полные условия Management и добавить другие обычные услуги. Проверка прав повторяется сервером в транзакции для каждой команды и replay; первоначальное требование override остается даже после последующей замены/удаления строки. Защита от доступа к чужим IDs, параметры SQL, Host/Origin/CSRF, строгие allowlists и private/no-store сохранены. [OWASP: authorization on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

Review связывает версии заказа/Draft/услуг/цен/расчетных конфигураций, current flags и policy digest. Обновление или архив источника не меняет сохраненную цену; требуется явное обновление строки и новый review. Snapshot использует клиента из frozen intake Stage05, а не текущее имя карточки: только id/kind/number/displayName, нужные поля исходных позиций, названия и версии услуг, цены/ставки/точные суммы/policy, сведения о записи согласования. Контактные данные и intake observations не дублируются в коммерческий снимок.

Fresh session guard, permissions, версии, Registered state, полнота, staleness, digest и расчет проверяются в одной транзакции с snapshot → Accepted → event → receipt. Уникальность order/draft не допускает второго принятия. Другой accept ID получает ссылку на уже принятый снимок; changed payload с прежним ID — conflict. Actor+UUID+normalized fingerprint+expected versions: exact replay 365 дней; известный просроченный ID не становится новой командой. Старый register replay возвращает прежний Registered receipt, не откатывая актуальный Accepted, номера, counters или active holds.

## Состояние интерфейса и приватность

Сохраненный Draft находится в SQLite. Несохраненные формы и точные submitted/unknown команды существуют только в RAM своего actor context. Навигация, Back, DE/RU и временный обрыв не меняют command ID/body. Неподтвержденный либо некорректно привязанный receipt не показывает ложный успех. Review блокирует параллельное редактирование скрытой формы. Возврат из B2B-карточки сохраняет allowlisted `?from=customers`.

При непрозрачном сбое чтения бизнес-данных или проверки сессии приватный интерфейс скрыт, команды сохраняются до валидированной проверки той же сессии. Потерянный/некорректный ответ на запись оставляет команду unknown с доступным exact retry; сам по себе не объявляет session/storage недоступными. Подтвержденный отказ storage/схемы/прав очищает все три бизнес-RAM-хранилища и скрывает панели; поздние ответы не восстанавливают старый actor. Явный offline logout немедленно очищает приватную RAM и сохраняет только временный opaque context+собственный CSRF для завершения отзыва. Открытые вкладки получают context-bound logout intent без токена; другая сессия не отзывается. Возобновление требует подтверждения от сервера. В persistent browser storage остается только предпочтение языка; PII/команды/секреты в URL, localStorage/sessionStorage или журналы не добавляются.

Сохранены Onest, брендовые цвета, native controls и общие motion tokens/CSS/WAAPI. Нет rolling totals, fade чисел/текста или ожидания animationend для записи. Reduced motion, короткое окно, keyboard/focus, text200 и автоматические a11y checks проверяются в браузерных сценариях. Это не ручная проверка Safari/VoiceOver и не настоящий browser zoom.

## Основная база и миграция

Исходный HEAD `b361e24c579ec2f54f04808067f26905730e23ab`; дерево было чистым. Фактический development dataset `8bf70d40-643d-454e-bc7e-6374b67a7205`: schema3,26 таблиц; owner1/roles2/credential1/bootstrap1; customers/orders/assets0. На начало этого этапа sessions3/access_commands4/security_events8 — сохранялась именно эта фактическая история, отличающаяся от старого отчета.

1. [Baseline](STAGE_06_BASELINE.json): metadata/ledger, counts+SHA прежних 26 таблиц без самих строк, integrity ok / FK0.
2. [Online backup до обслуживания](STAGE_06_PRE_MAINTENANCE_BACKUP.json): WAL-consistent, isolated restoreVerified true; SHA `7be941524934b74b525d5081dbf9a937f77746bbee1bfa1c8b310ba6561c52dd`. На проверенных портах preview этого проекта уже не работал; чужие Next-процессы не останавливались.
3. После native tests и backup/restore выполнен явный `services:upgrade`: [schema3→4](STAGE_06_MAIN_UPGRADE.json), второй online backup+restore, все прежние строки/metadata/ledger1–3/bootstrap сохранены, integrity ok/FK0.
4. [Повтор обслуживания](STAGE_06_MAIN_UPGRADE_REPEAT.json):4→4 existing, сохранены все35таблиц. Никаких новых сотрудников/паролей/bootstrap/клиентов/заказов/тарифов/tax настроек в main.

Миграции1–3 неизменны; migration4 checksum `c7156e9f1b19112e40ba9aab3fcfc6a84ff8f3efb4ac4b76d7a874499ddd8350`, после применения также frozen. Девять новых таблиц: service_catalog, service_catalog_revisions, tax_configuration_versions, service_price_versions, commercial_drafts, commercial_lines, commercial_acceptances, pricing_commands, pricing_events. В main они пусты.

Для расширения CHECK orders контролируемый rebuild выполняется только maintenance connection: foreign_keys OFF **до** BEGIN IMMEDIATE; создать новую таблицу → скопировать → удалить старую → переименовать новую; восстановить зависимости/индексы/триггеры; foreign_key_check до commit; foreign_keys ON в finally. Ошибка откатывает DDL/metadata/ledger и восстанавливает FK. Это рекомендованный порядок SQLite, не старое rename-old-first и не writable_schema. [SQLite generalized ALTER TABLE](https://www.sqlite.org/lang_altertable.html#otheralter).

GET/import/build/render не мигрируют/seed/repair. Missing/corrupt/schema mismatch не заменяются пустой БД. Неизвестный/production marker и test→main maintenance отвергаются. WAL/SHM вручную не удалялись. Online backup учитывает WAL, восстановление проверяется отдельно; копии на том же Mac — защита обслуживания, а не независимое аварийное восстановление. [SQLite backup API](https://www.sqlite.org/backup.html).

## Проверки и происхождение отказов

Адресные этапы до финального gate:

- Native storage: populated/empty3→4, repeat, все26 прежних таблиц/credentials/номера/holds, WAL backup/restore, независимые процессы upgrade, реальные FULL/BUSY, восстановление FK, import/missing/corrupt/environment guards.
- Native pricing: реальная SQLite и отдельные процессы для CAS/двух accept, роли/replay/expiry, независимая арифметика, immutable snapshots, audit/FULL/BUSY rollback. Истечение replay проверяется управляемыми часами приложения, не изменением системных часов.
- `stage06-http-01`:10/10 Chromium +10/10 WebKit, actual production HTTP, exit0. Каталог/CAS/история, B2C/B2B30+20/5+25/piece, manual/free, missing/foreign/duplicate/units, staleness, конкурентный accept, replay/revoke, transport guards — PASS.
- `stage06-ui-01`:17/18 Chromium; один setup failure — не переключен B2B filter. Сохраняется локально, не считается финальным evidence.
- `stage06-ui-02`:16/18 в каждом браузере. Один реальный дефект fromCustomers исправлен в переходах таблицы и registration recovery. Второй отказ — проверка пыталась повторно нажать кнопку Retry уже после автоматического завершения выхода инициирующей вкладки; проверка уточнена: peer Retry отзывает сессию, обе вкладки должны показывать Guest/login, private RAM отсутствует. Результаты не объявляются PASS задним числом.
- `stage06-navlogout-03`:2/2 Chromium +2/2 WebKit — исправленный B2B origin и peer-first offline logout PASS на свежей сборке.
- `stage06-restart-01`: реальный stop/start процесса с коммерческим Draft и Accepted, deep-equal snapshot/версии/суммы, fresh login, старые RS/AS/intakes/history/receipts и missing/corrupt DE/RU — PASS.

Audit failure моделируется временным SQLite trigger, запрещающим обязательное event после записи строк/снимка; FULL вызывается ограничением max_page_count и временным trigger, пытающимся записать большой blob после snapshot: движок реально возвращает SQLITE_FULL. BUSY — другое реальное соединение/процесс с BEGIN IMMEDIATE; проверяется безопасный STORAGE_UNAVAILABLE и отсутствие изменений, native code property SQLITE_BUSY отдельно не перехватывается. Это контролируемые испытания на isolated test DB, не физическое заполнение диска Mac. Потерянный ответ AFTERcommit воспроизводится browser route.fetch реального HTTP, затем route.abort и exact replay, а не mock принятия.

## Соответствие 18 обязательным группам

| № PROMPT007 | Проверяемое поведение | Воспроизводимый источник |
| --- | --- | --- |
|1| Empty/populated upgrade, repeat, WAL restore, все предыдущие записи | pricing-storage.test.ts + main JSON evidence |
|2| DE/RU service, publish/revise/archive, missing ≠0, no seed | pricing-service.test.ts, pricing-http.spec.ts, pricing-workspace.spec.ts |
|3| B2C2вещи/2услуги, saved Draft/review/одинAccepted/RSAS | все три pricing suites |
|4| B2B30/отдельно20 той же ORG/5+25/piece, original scope | pricing-service.test.ts + pricing-http.spec.ts + UI NET/GROSS30 |
|5| Management override/reason/free, Reception protected | service + HTTP + UI |
|6| Независимые NET/GROSS/half-cent/multiple/taxgroup/parser/overflow | money-calculation.test.ts + HTTP + UI |
|7| Пустые/неполные/чужие/units/duplicate/full coverage/согласование | service + HTTP + UI |
|8| Версии источников между review/commit, Accepted immutable | service + HTTP + UI stale |
|9| Concurrent edit и accept разных актеров/ID, один snapshot/event | native separate processes + HTTP |
|10| Exact/changed/expired/revoked replay, lost response обоих браузеров | service controlled clock + actual HTTP/UI |
|11| Audit/FULL/BUSY rollback, no half snapshot | pricing-service/storage native controlled faults |
|12| Настоящий restart Draft/Accepted, revoked old session/fresh login | check-access-lifecycle.ts |
|13| Register replay не откатывает Accepted/counters/active AS | service + HTTP + lifecycle |
|14| HTTP/service roles/IDs/CSRF/Host/Origin/history/privacy | service + HTTP + existing access regression |
|15| DE/RU/raw input/Back/B2Borigin/logout/switch/late/storage | pricing-workspace.spec.ts + прежние browser suites |
|16| DEMO no writes, unseeded main, no payment/invoice/processing claims | pricing UI + business table fingerprint regression + main JSON |
|17| Calendar deadlines/intake immutable, язык не меняет данные | service exact intake comparison + HTTP + existing order UI |
|18| Build/render preservation, missing/corrupt/test→main guards, старый маршрут | verify lifecycle + native guards + all existing browser suites |

## Финальный gate, изображения и handoff

`caffeinate -di env RS_BROWSER_RUN=stage06-verify-02 fnm exec --using=24.19.0 npm run verify` из `01-Application`, exit0, Node24.19.0. [Машиночитаемое доказательство](STAGE_06_VERIFICATION.json).

| Проверка окончательного кода | Результат |
| --- | --- |
| Typecheck, ESLint, workspace hygiene, production build | PASS |
| Unit/native SQLite/process/money/UI-state | 289/289,21файл |
| Chromium,6изолированных bundles | 115/115 |
| WebKit,6изолированных bundles | 115/115 |
| Skipped / unexpected / flaky | 0 /0 /0 |
| Dev/start/stop, loopback sockets, main bytes/mtimes | PASS |
| Secure/HttpOnly/SameSite loopback cookie в обоих браузерах | PASS |
| Настоящий restart Draft/Accepted/RS/AS/history/replay + fresh login | PASS |
| Missing/corrupt DB, безопасный DE/RU экран без repair/seed | PASS |
| Актуальный npm audit |0известных advisories; lockfile без изменений |

Перед фактическим gate была ошибка запуска `verify-01` из корня репозитория без package.json: npm exit254 до выполнения проверок. Она сохранена в ignored `STAGE_06_VERIFY_01.log`, не засчитывается как функциональный прогон. Правильный `verify-02` прошел полностью. Его неизмененный локальный журнал `STAGE_06_VERIFY_02.log` исключен из Git; SHA записан в verification JSON. Проверка advisories и bounded source reviews не заменяют независимый security audit.

[Source proof](STAGE_06_GATE_SOURCE_01.json):193файла src/scripts/tests/public/конфигурации; до/после gate SHA `a751de9cb6cd194b2d7248f37472ebab747762fc40e36290e84feeb3139e41da` совпал. Сгенерированный Next next-env.d.ts и .DS_Store исключены; после gate код/тесты/конфигурация не менялись. Финальные дополнения — документация и evidence.

[Main final](STAGE_06_MAIN_FINAL.json) и [после запуска preview](STAGE_06_MAIN_AFTER_PREVIEW.json): все26прежних таблиц сверены с первоначальным baseline; ожидаемые исключения только schema_version4 и ledger4. Owner1/credential1/roles2/bootstrap1, customers/orders/assets0,35таблиц,9новыхтаблицпусты, integrityok/FK0. Вход/backup/bootstrap/идентичность не пересоздавались. Предыдущие Stage03–05 reports/screenshots сохранены байт-в-байт.

[Окончательные изображения](STAGE_06_SCREENSHOTS.json):82PNG с SHA/размерами —14новых services/pricing,66регрессионных,2actualmainlogin. Все14новых и2login визуально просмотрены. Каталог, B2C, B2B30, Accepted, stale/conflict, unknown, RU/DE и short/text200/reduced показывают реальные состояния. Не утверждается отдельный ручной просмотр каждого регрессионного изображения. При CSS text200 буквенный знак в фиксированной боковой панели обрезается; основные поля/цифры/действия доступны, но полировка этого декоративного элемента остается OWNER REVIEW. Настоящий browser zoom и ручной Safari/VoiceOver не проверены.

[Preview](STAGE_06_PREVIEW.json): один owned production-build preview на development dataset `http://127.0.0.1:4317/login`, wrapper65487/Next65488, session91192. Порты4318–4320 свободны. [Hydrated login](STAGE_06_PREVIEW_LOGIN.json) проверен Chromium/WebKit: HTTP200, обычная форма входа, пустые поля, private shell отсутствует, setupRequired=false. Пароль не вводился. Открытие панели Codex queued; доступность сервера подтверждена отдельно.

Перед локальным commit проверены Git-исключения SQLite/backups/секретов/profiles/storageState/logs и obvious-secret patterns. Ни main, ни credentials, ни browser profiles не включаются. Коммит локальный, без push/remote/публикации. После handoff работа останавливается; следующий этап не начинается.

OWNER REVIEW: профессиональная приемка сценариев и визуального языка, подтвержденный прайс и расчетные/налоговые условия, полномочия ролей, лимиты/retention/replay, будущая процедура изменений после Accepted. Ручные Safari/VoiceOver/настоящий browser zoom/другой Mac, production-data admission, независимый security audit и налоговая/бухгалтерская сертификация — NOT VERIFIED / OUT OF SCOPE.

Для просмотра после handoff: обычный существующий вход владельца → Настройки → Каталог услуг. Каталог первоначально пуст. Владелец может явно создать TEST service DE/RU, TEST расчетную конфигурацию с выбранной ставкой, затем версию цены с выбранными B2C/B2B, единицей и NET/GROSS. На синтетическом Registered-заказе создать коммерческий Draft, добавить услуги ко всем исходным позициям, проверить серверные итоги, выполнить review, вручную заполнить факт согласования и отдельный checkbox. Основная база не заполнена агентом для демонстрации. Пароль владельца не запрашивался и не вводился, bootstrap не повторялся.
