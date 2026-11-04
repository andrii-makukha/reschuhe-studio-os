# Stage 05 — Orders & Asset Identity Foundation

04.11.2026 · PROMPT006 · **STAGE 05 — READY FOR OWNER REVIEW**. Полный verify-02 завершен с exit0. Это не допуск к реальным клиентским данным.

## Результат и границы

Реализован маршрут: существующий B2C/B2B → сохраненный Draft → отдельные сохраненные позиции → просмотр серверного снимка → внутренняя регистрация Registered с RS/AS → поиск, повторное открытие, карточка вещи и история. Регистрация отделена от будущего коммерческого Accepted. Услуги, стоимость, оплата, обработка и выдача не объявляются настроенными.

Сохранены Staff Access, Customer Workspace, Onest, брендовые токены, native controls, единая motion foundation и DE/RU. Новых зависимостей нет; package-lock не изменен. Исходники публичного сайта, другие репозитории и синхронизированные sources не затрагивались. Desktop → encrypted SSD → локальный сервер остается планом; transfer, .app и публикация не выполнялись.

## Основная база и миграция — PASS

Исходный HEAD `e6b9206`, чистое рабочее дерево. Проверенная development-база: schema 2, dataset `8bf70d40-643d-454e-bc7e-6374b67a7205`, owner 1 / bootstrap 1 / customer 0. Существующий владелец не отсутствовал; пароль не спрашивался и не сбрасывался, bootstrap не повторялся.

1. [Baseline всех 18 таблиц](STAGE_05_BASELINE.json): counts + SHA строк без самих строк, integrity ok / FK 0; точные старые ledger records.
2. [Online backup до остановки](STAGE_05_PRE_MAINTENANCE_BACKUP.json): schema 2, isolated restoreVerified true, SHA `f09675afc9e6631a32873e6ccd35a5eef227e2f7875bacdd95597d7540ceb885`.
3. Проверены cwd/command прежних owned wrapper 8869 / Next 8872, loopback 4317. Только после backup wrapper штатно остановлен. Ни чужие процессы, ни порты не освобождались принудительно.
4. [Явный upgrade](STAGE_05_MAIN_UPGRADE.json): второй online backup + isolated restore; schema 2 → 3; previousRowsPreserved / metadataPreserved / previousMigrationRecordsPreserved — true; bootstrap 1 / integrity ok / FK 0.
5. [Повтор CLI](STAGE_05_MAIN_UPGRADE_REPEAT.json): schema 3 → 3, existing; все 26 таблиц сохранены. Основная база не заполнялась синтетическими клиентами, заказами или историческими визитами.

Migration 1 checksum `b3128e90b788f1de7ec84bc6e2152710a3a7d47caf40cd9d8e8ee1e5fea171c3` и migration 2 `6426effd9d79e3b212b6fe5f5327e73718efacc224038ba228ef013312fa1a0d` неизменны. Migration 3 `f0ccaa23555319ad3958ac9f3e1d9e6aa872558e4224c2066f2f6122818a9757` добавляет 8 таблиц без rebuild прежних 18. Защита schema objects, checksums и metadata обновлена; GET, import и build не мигрируют и не пересоздают базу.

Резервные копии имеют приватный доступ, исключены из Git и хранятся на том же Mac; восстановление проверено. Это не независимый production recovery. Общий SHA живой базы до/после разрешенной миграции не сравнивался как требование неизменности: сравнивались прежние записи, metadata, ledger и ожидаемые изменения схемы.

## Реализация

- **Атомарность:** один короткий BEGIN IMMEDIATE, свежий guard в той же транзакции, версия и server review digest, активность и relations, RS/AS counters, snapshot, начальные WorkLot, active holds, event и минимальный receipt. Любой отказ откатывает весь набор.
- **Номера:** RS — по серверному году регистрации Europe/Berlin и C/B; AS глобален, без годового сброса и обрезания. Draft имеет только UUID. K/ORG не перевыдаются.
- **Идентичность:** Asset — физическая вещь; OrderItem — визит; WorkLot — начальная операционная связь. Группа — без AS, индивидуальная позиция — quantity 1. Повтор — для того же клиента, с явным подтверждением физической вещи, без matching по model/size; duplicate, foreign и active AS блокируются. PK(asset_id) защищает один active visit; release API отсутствует. История читается через WorkLot.
- **Снимки:** необходимые данные клиента берутся с сервера; включаются только выбранные contact/unit. Описания, состояние, наблюдения и срок визита неизменяемы после регистрации. Живой клиент остается связан; rename не переписывает прошлое. Срок — календарный YYYY-MM-DD/null; range/partial указаны явно, pair/piece учитываются раздельно.
- **Права:** orders read/create/update/register и assets read/select — для Management/Reception, с kind customer guard; Admin-only и ProcessingEmployee — без общего реестра. HTTP, RSC, service, nested IDs и replay защищены; no-store, Host/Origin, CSRF, 16 KiB, allowlists и SQL parameters сохранены.
- **Повторы:** actor + command ID + normalized fingerprint + expectedVersion, 365 d; expired known key не становится новой командой; при lost response используются точно те же ID/body. Разные команды на один Draft возвращают существующую регистрацию. Receipt — без полного PII payload.
- **RAM/DB:** явные небольшие сохранения; DB Draft переживает restart. RAM, forms, queries и commands привязаны к сотруднику и очищаются при security reset. Обычная навигация сохраняет pending/unknown immutable commands и доступный retry. DEMO — отдельно, без business writes, смешивания IDs, фиктивных цен и готовности.

## Покрытие требований

| № PROMPT 006 | Реально выполненная проверка | Вид доказательства |
| --- | --- | --- |
| 1 | Пустая и заполненная v2; все 18 таблиц; credential hash и проверка пароля; archive, counters, events, receipts, metadata, ledger, повтор и WAL restore. | Native SQLite + main maintenance evidence. |
| 2 | B2C: 2 новые пары; Draft без RS/AS; одна C + два AS. | Native + actual HTTP + UI обоих браузеров. |
| 3 | Reload и настоящий stop/start процесса: Draft/items, Registered/AS/history/replay сохраняются; старая сессия отозвана. | UI + actual process lifecycle. |
| 4 | Тот же K/ORG, отдельный новый заказ; прежний AS не перевыдается. | HTTP/UI для того же клиента + native reuse fixture. |
| 5 | Завершенный прежний визит и новый intake при неизменном AS. | Только подготовленная HandedOver fixture в изолированной БД; UI выдачи не реализован. |
| 6 | Одинаковая model — разные AS; foreign/missing AS — одинаковый 404; duplicate и simultaneous active отклоняются. | Native / independent process + HTTP + AS-picker UI. |
| 7 | 30 individual / группа 30 / 5 + 25 / следующий 20 / смешанные piece-pair. | Native; group/piece — actual HTTP/UI. |
| 8 | Foreign contact/unit, архив, stale customer/child/asset review; прежние заказы архивного клиента читаются. | Native + HTTP; выбранные related contact/unit — UI. |
| 9 | Уникальные RS/AS разных заказов; разные команды и actors на один Draft — одна регистрация. | Настоящие независимые процессы + parallel HTTP. |
| 10 | Exact replay, changed payload, revoked replay, expired key и дублирующие запросы. | Native + HTTP; UI canonical command lock. |
| 11 | Ответ прерван после реального commit; unknown UI, точный retry и одинаковые AS. | Actual route.fetch commit + abort в Chromium/WebKit. |
| 12 | Rollback audit после выделения номеров; настоящее SQLITE_FULL/BUSY; без половины заказа, нового AS и counter advance. | Native SQLite с контролируемым fault injection, лимитом страниц и занятым соединением. |
| 13 | Декабрьский Draft → январская регистрация; C/B/year Berlin-vs-UTC, длинные номера и календарные даты. | Управляемый server clock в native + HTTP/UI календарных дат. |
| 14 | Rename клиента не меняет snapshot/RS/AS; Registered Draft PATCH запрещен. | Native + HTTP. |
| 15 | Роли, IDOR, серверный DAL, HTTP, Host/Origin, CSRF, bounds и AS history; lifecycle/release routes отсутствуют. | Native direct service + actual HTTP + RSC route guards. |
| 16 | DE/RU, forms, return context, logout, switch и late actor response; нет PII в browser storage; поисковый запрос — вне URL. | Actual UI обоих браузеров; отсутствие runtime PII payload logs проверено по коду. |
| 17 | DEMO opt-in не пишет в business DB/fs; новый business fingerprint по 16 таблицам; persisted и DEMO не смешиваются. | Прежние assertions расширены + новый actual UI. |
| 18 | Missing, corrupt, unknown dataset, schema objects, production и test → main guards; без replacement/write. | Native guards + existing lifecycle DE/RU UI обоих браузеров. |

Подготовленная historical fixture не выдается за выполненный процесс обработки/выдачи. Прямые server actions для заказов не реализованы: защищенный service/DAL вызывается через guarded HTTP, страницы передают только opaque UUID. Проверки generated HTML/HTTP не заменяют ручной аудит всей безопасности.

## Найденные и исправленные проблемы

- Первая HTTP-попытка `stage05-http-01`: 6/8 на каждый браузер. Реальная ошибка: foreign unit/contact попадали в FK до domain validation и давали 503; prevalidation перемещена внутрь транзакции до INSERT. Теперь для foreign/missing возвращается 400 INVALID_RELATION. Ожидание foreign AS 400 исправлено на privacy-safe 404 NOT_FOUND, одинаковый с missing. Active AS review проверяется отдельно от register.
- Независимый readonly audit нашел 3 P2 UI: потеря pending/unknown при discard, недоступный retry после Back/remount, поздний review скрывает новый RAM-ввод. Исправлены сохранением canonical commands, общим per-order recovery и блокировкой / fresh-ref проверкой review. Все 3 проверены actual UI; повторный readonly review не нашел оставшихся P1/P2 в этих механизмах.
- `stage05-orders-02`: Chromium 18/20, WebKit 19/20. Отказы тестовых селекторов: AS text содержал декоративную ↗, Back link содержал ←. Тесты уточнены без ослабления business assertions. Этот run предшествует последнему WorkLot history join и translations.
- `stage05-orders-03`: свежая сборка, 21/21 Chromium + 21/21 WebKit, 0 skipped/flaky. Включены B2B metadata и все 3 regressions. Последние переводы уточняют AS-only поиск и множественные формы pair/piece.

Предыдущие результаты сохранены отдельно в ignored test-results/logs; исторические Stage 03/04 screenshots/reports не перезаписаны. Финальный verify и source proof приведены ниже.

## Ограничения

Реальные клиентские данные не разрешены. OWNER REVIEW: конкретные permissions; поля и пределы — 100 items / 10000 qty / pages 20, max 50 / 365 d replay; session, rate, retention и дальнейшее исправление зарегистрированного приема. Прикладного шифрования и независимого production backup/recovery нет. HandedOver — только историческая fixture; скрытой release button нет. Processing, assignment, QC, split, merge, partial handover, services, prices, VAT, payment, invoices, PDF, photos, files, email, QR, ownership transfer, portal, SSD, .app и network server не реализованы.

Ручной Safari, VoiceOver, настоящий browser zoom, проверка на другом Mac и production-data admission — **NOT VERIFIED / OUT OF SCOPE**. Автоматический WebKit и CSS text 200 не заменяют эти проверки. Визуальная приемка владельцем — отдельно. Публикации, push, remote и merge нет.


## Финальная проверка — PASS

`RS_BROWSER_RUN=stage05-verify-02 fnm exec --using=24.19.0 npm run verify`, exit0. Node v24.19.0. 233 unit tests в 17 файлах ; 174 browser checks,87 на каждый Chromium/WebKit; skipped 0/flaky 0. Typecheck, ESLint, workspace hygiene, production build, прежние и новые сценарии, dev/start/stop, protected cookies, настоящий restart с Draft/Registered/AS/history и missing/corrupt storage — PASS. [Машиночитаемое доказательство](STAGE_05_VERIFICATION.json).

Source proof 159 файлов до/после совпал: `b27e7ce3b5bbd70c3ec21a7fb9d2d91dee64d37b3c0a8d6f8a7d9114f1753a67`. [Реестр](STAGE_05_GATE_SOURCE_02.json). Он включает src/scripts/tests и конфигурацию; автоматически создаваемые Next type files не считаются бизнес-исходниками. После gate код/тесты/конфигурация не менялись. Актуальный npm audit:0 известных уязвимостей, новых dependencies нет, package-lock без изменений. Это проверка известных advisories, не обещание абсолютной безопасности.

Первый полный verify-01 также прошел с 233/174. После визуального просмотра единственная дополнительная правка — scroll-to-top перед полностраничным screenshot новых экранов; затем выполнен весь verify-02. Оба результата сохранены, прежний source proof не перезаписан. Логи локально: `STAGE_05_VERIFY_01.log` и `STAGE_05_VERIFY_02.log` (ignored).

[Final main evidence](STAGE_05_MAIN_FINAL.json): все 18 прежних таблиц сверены с исходным baseline, с ожидаемыми исключениями только schema_version3 и новой строкой ledger3. Owner1/bootstrap1/customer0/orders0/assets0;26 таблиц, integrityok/FK0. Новых сотрудников, клиентов, заказов и исторических fixtures в main не создавали.

[Финальные screenshots](STAGE_05_SCREENSHOTS.json):66 PNG —14 содержательных новых orders/assets и52 регрессионных снимка прежних разделов. В новых 14: B2CсоставRU,RegisteredRS/ASRU,B2BgroupDE,ASpickerDE,conflictDE,unknownDE,short/text200/reducedRU, каждый в Chromium/WebKit. Все synthetic, без credentials/tokens. Визуально просмотрены зарегистрированный прием и финальный B2Breview; пользовательская приемка отдельно. Ранние diagnosticshots/logs остаются локально ignored, не удалены и не подменяют финальное evidence.

[Preview evidence](STAGE_05_PREVIEW.json): один owned preview `http://127.0.0.1:4317/login`, wrapper17741/Next17742, execsession59541. Test ports4318–4320 освобождены. Форма обычного входа существующего владельца полностью загружена и проверена в Chromium/WebKit; setupRequired=false, пароль не вводился. Дополнительные 2 снимка main login: `stage-05-preview-login-chromium.png` и `stage-05-preview-login-webkit.png`. Открытие панели Codex поставлено в очередь; сервер доступен сейчас. Чужие Next-процессы из других рабочих корней не останавливались.

Git-исключения SQLite/backups/files/secrets/profiles/logs проверены перед локальным commit. Публикация/push/remote отсутствуют. После коммита и итогового сообщения работа останавливается.
