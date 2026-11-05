# Состояние ReSchuhe Studio OS

Обновлено:5ноября2026, Europe/Berlin.

**STAGE 06 — READY FOR OWNER REVIEW**

Каталог, сохраняемые коммерческие условия и первый Accepted реализованы на существующих Staff Access, Customer Workspace, Orders/Assets и motion. Окончательный статус и проверяемые результаты — в [отчете Stage06](05-Test-Reports/STAGE_06_SERVICES_PRICING_REPORT.md). Полный verify-02 окончательного кода завершен с exit0:289unit/native и230browser checks; source193файла до/после совпал. Следующий этап не начинается.

FINAL PRODUCT: Standalone macOS Application (.app)

NO TERMINAL REQUIRED FOR DAILY USE — требование будущей упаковки.

CURRENT IMPLEMENTATION: Local Development Application / Staff Access + Persistent Customers + Orders & Assets + Services & Commercial Acceptance / Desktop Packaging Not Implemented

## Реализовано

- Индивидуальные аккаунты/Argon2id/отзываемые sessions, роли и staff management; сохраняемые B2C/B2B/K/ORG/контакты/подразделения. Владелец и его прежние данные доступа сохранены.
- Draft→Registered: неизменный intake/RS/индивидуальные AS/начальные WorkLot/active holds. Группа не получает AS; физическая идентичность выбирается явно. Release API отсутствует.
- Минимальный редактируемый каталог в существующих настройках: DE/RU, направления ухода, применимость, append-only service/price/tax revisions, explicit EUR NET/GROSS source. Без автоматического main seed/реального прайса/налогового профиля.
- Отдельный коммерческий draft для Registered; маленькие versioned команды. Полный scope исходного OrderItem, quantity из приема, без дублей услуги и зависимости от числа WorkLot leaves. Missing сохраняется как incomplete, не0; stale требует явного refresh/new review.
- Integer cents/BigInt/overflow guards, `line-half-up-v1`, явный NET/GROSS и ratebps. Суммы line/tax group/order точны по принятой инженерной политике. Бухгалтерская/налоговая применимость не утверждена.
- Management управляет каталогом/конфигурацией, назначает manual/free с reason. Reception читает manual/free защищенно без edit/remove/refresh, может готовить обычные строки и review/Accepted. Admin-only/ProcessingEmployee общего pricing доступа не имеют.
- Server review→явный agreement fact сотрудника→один immutable Accepted в коротком BEGIN IMMEDIATE со fresh guard/versions/digest/coverage/math, snapshot/order/event/receipt. Нет подписи клиента в приложении. Intake/RS/AS/сроки/active holds сохраняются, WorkLot processing не начинается.
- Exact actor+commandId+fingerprint replay365d; свежие права включая исходный override. Известный expiredkey не становится новым. Старый register replay не понижает текущий Accepted. Unknown сохраняет exact ID/body при обычной навигации/Back/DE/RU.
- Несохраненный ввод только RAM, сохраненный проект SQLite. Непрозрачный отказ чтения/проверки access session скрывает private DOM до validated same-context session. Непрозрачный отказ записи/некорректная квитанция остается unknown с видимым exact retry и сохраненным commandId/body, без немедленной общей блокировки. Security reset очищает все соседние business providers. Offline logout завершается отзывом исходной server session, context-bound intent между вкладками без CSRF/PII.
- Прежние Onest/токены/native controls/WAAPI, reduced motion и DE/RU; цифры/текст устойчивы. DEMO изолирован и не пишет. Новых зависимостей нет.

## Основная база — schema4

Main проверен как development, dataset `8bf70d40-643d-454e-bc7e-6374b67a7205`. Явный3→4 upgrade выполнен после baseline, online WAL backup/isolated restore и повторной резервной копии CLI. Count+digest всех26прежних таблиц, metadata identity/bootstrap и ledger1–3 сохранены; integrityok/FK0. Повтор4→4existing,35таблиц. Frozen1–3 неизменны; checksum4 `c7156e9f1b19112e40ba9aab3fcfc6a84ff8f3efb4ac4b76d7a874499ddd8350`.

Девять новых pricing tables main пусты. Owner1/bootstrap1 сохранены, пароль/роли/история не пересозданы; новых клиентов/заказов/сотрудников/тарифов/ставок автоматически не создавали. GET/import/build/render не мигрируют/seed, missing/corrupt не заменяются пустой БД. Same-Mac backup не заменяет независимый recovery.

[Baseline](05-Test-Reports/STAGE_06_BASELINE.json) · [Backup](05-Test-Reports/STAGE_06_PRE_MAINTENANCE_BACKUP.json) · [Upgrade](05-Test-Reports/STAGE_06_MAIN_UPGRADE.json) · [Повтор](05-Test-Reports/STAGE_06_MAIN_UPGRADE_REPEAT.json). Сверка после полного gate и после preview сохранила все прежние строки; [final main](05-Test-Reports/STAGE_06_MAIN_FINAL.json), [after preview](05-Test-Reports/STAGE_06_MAIN_AFTER_PREVIEW.json).

## Проверки и вход

Stage06: полный verify-02 PASS —289unit/native в21файле;115Chromium+115WebKit,0skipped/flaky/unexpected. Typecheck/lint/workspace/build, dev/start/stop/main preservation, cookies, actual restart commercial Draft/Accepted/RSAS/history и missing/corrupt storage PASS.193source SHA a751de9cb6cd194b2d7248f37472ebab747762fc40e36290e84feeb3139e41da совпал. Audit0 известных advisories. Точные PASS/FAIL/NOT VERIFIED, source proof и screenshots — только в [финальном отчете Stage06](05-Test-Reports/STAGE_06_SERVICES_PRICING_REPORT.md). Ручной Safari/VoiceOver/настоящий browser zoom/другой Mac отдельно не проверены; автоматический WebKit и text scaling их не заменяют.

Исторический Stage05 остается **READY FOR OWNER REVIEW**,233unit/174browser, source proof159файлов; [его неизменяемый отчет](05-Test-Reports/STAGE_05_ORDER_ASSET_REPORT.md) не является проверкой Stage06. Статус READY не означает APPROVED BY OWNER.

Вход существующего владельца: [127.0.0.1:4317/login](http://127.0.0.1:4317/login), один owned preview запущен и проверен: wrapper65487/Next65488, session91192, test ports4318–4320свободны. [Preview evidence](05-Test-Reports/STAGE_06_PREVIEW.json), обычная hydrated login форма в Chromium/WebKit, setupRequiredfalse. Панель Codex queued. Bootstrap повторять и пароль владельца спрашивать не нужно. TEST-путь: [README](README.md), архитектурный контракт: [SERVICES_PRICING_IMPLEMENTATION](03-Documentation/02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md).

## Ограничения и OWNER REVIEW

Только synthetic development. До эксплуатации проверить реальные тарифы/налоговый профиль, agreement evidence/полномочия, concrete permissions, arithmetic/E-Kasse/future invoice compatibility, пределы100items/10000qty/500lines/pages20,max50,offset10000/replay365d/session/rate/retention и визуальный результат. Прикладного шифрования и независимого production backup/recovery нет. Независимого security audit/налоговой сертификации и допуска реальных клиентов нет.

Обработка/назначение/QC/split/merge/выдача/release AS, исправление intake/Accepted/второе согласование/отмена, скидки/оплаты/счета/PDF/фото/файлы/почта/QR/портал/SSD/.app/LAN/cloud не реализованы. Публичный сайт и другие проекты не меняются. Remote/push/публикации нет; после локального коммита и итогового отчета — остановка.

[Контрольная запись](03-Documentation/00-Project-Management/IMPLEMENTATION_PROGRESS.md) · [Единый журнал решений](03-Documentation/00-Project-Management/DECISION_LOG.md).
