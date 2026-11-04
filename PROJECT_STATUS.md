# Состояние ReSchuhe Studio OS

Обновлено: 4 ноября 2026, Europe/Berlin.

**STAGE 05 — READY FOR OWNER REVIEW**

Постоянные заказы и идентичность вещей реализованы на существующем Staff Access, Customer Workspace и motion-фундаменте. Полный verify-02 прошел на окончательном коде; исходники после gate не изменились. Следующий этап не начинается.

FINAL PRODUCT: Standalone macOS Application (.app)

NO TERMINAL REQUIRED FOR DAILY USE — требование будущей упаковки.

CURRENT IMPLEMENTATION: Local Development Application / Staff Access + Persistent Customers + Orders & Asset Identity / Desktop Packaging Not Implemented

## Реализовано

- Индивидуальные аккаунты сотрудников, Argon2id, отзываемые серверные сессии, роли и управление сотрудниками. Конкретные order/asset permissions для Management и Reception; Admin без бизнес-роли и ProcessingEmployee общего доступа не получили.
- Сохраняемые B2C/B2B, поиск/создание/правка/архив, постоянные K/ORG, контакты/подразделения и отдельный явный основной контакт.
- Сохраненный Draft без RS → состав → server review → внутренняя регистрация Registered → RS/AS → повторное открытие/поиск/история вещи. Registered не означает коммерческого согласования, оплаты, обработки или готовности.
- AS только у индивидуальной физической единицы; группа без AS. Asset/OrderItem/WorkLot различаются. Повтор same-customer с явной проверкой физической вещи; один активный визит на AS защищен PK, скрытой команды release нет.
- Однотранзакционная регистрация с Berlin-year C/B RS, глобальным AS, неизменяемым приемным снимком, WorkLot, active holds, обязательными audit/receipt. Версии и server digest требуют нового review после изменений.
- Минимальные actor-scoped receipts с exact replay365d и защитой известных истекших keys. Неизвестный результат отображается честно; original ID/body и доступный retry сохраняются при обычной навигации. Saved DB Draft переживает restart, несохраненный RAM-ввод — нет.
- DE/RU сохраняет ввод/данные; pair/piece и календарные сроки не смешиваются. Private RAM очищается при logout/switch/revoke/storage error, поздние ответы отбрасываются. DEMO отдельно и не пишет бизнес-данные.
- Onest/брендовые токены/native controls и motion CSS/WAAPI, reduced motion; приватный DOM удаляется без ожидания анимации. Новых зависимостей нет.

## Существующие данные

Владелец сохранен: account1/bootstrap1, прежние пароль/роли/история. Повторный bootstrap не нужен. Main schema2→3 обновлена явно после online backup с isolated restore до остановки owned preview и еще одного backup/restore после остановки. Count+digest всех18прежних таблиц, metadata identity/bootstrap и migrations1/2 сохранены. Повтор CLI existing. Main не заполнялся клиентами, заказами, AS или историческими визитами.

[Baseline](05-Test-Reports/STAGE_05_BASELINE.json) · [Online backup](05-Test-Reports/STAGE_05_PRE_MAINTENANCE_BACKUP.json) · [Upgrade](05-Test-Reports/STAGE_05_MAIN_UPGRADE.json) · [Повтор](05-Test-Reports/STAGE_05_MAIN_UPGRADE_REPEAT.json).

Schema3 содержит26 таблиц, migration1/2 SQL/checksums неизменны. Health/backup/guards понимают актуальную версию; GET/import/build не мигрируют, не seed и не заменяют поврежденную базу.

## Проверки

**PASS:** полный `stage05-verify-02`, exit0:233 unit /17 files,174 browser (87 Chromium + 87 WebKit),0 flaky/skipped. Typecheck/lint/workspace/build, dev/start/stop с сохранением основной базы, Secure-cookie roundtrip, настоящий restart с Draft/Registered/RS/AS/history, missing/corrupt DE/RU — PASS. Актуальный npm audit:0 известных уязвимостей, lockfile не менялся.159 source files до/после совпадают: `b27e7ce3b5bbd70c3ec21a7fb9d2d91dee64d37b3c0a8d6f8a7d9114f1753a67`.

[Обезличенный результат](05-Test-Reports/STAGE_05_VERIFICATION.json) · [Финальная основная база](05-Test-Reports/STAGE_05_MAIN_FINAL.json) · [Реестр 66 снимков: 14 новых + 52 регрессии](05-Test-Reports/STAGE_05_SCREENSHOTS.json).

[Полный отчет](05-Test-Reports/STAGE_05_ORDER_ASSET_REPORT.md) различает actual UI/HTTP/process и подготовленный historical HandedOver fixture. Ручной Safari/VoiceOver/настоящий browser zoom отдельно не проверены. Визуальная приемка владельцем остается отдельной.

Один проверенный preview: [127.0.0.1:4317/login](http://127.0.0.1:4317/login). Обычный вход прежнего владельца, bootstrap не нужен. Полностью загруженная форма проверена в Chromium/WebKit, setupRequired=false; пароль не вводился. [Доказательство](05-Test-Reports/STAGE_05_PREVIEW.json). Открытие панели Codex поставлено в очередь; сервер доступен сейчас.

[Контрольная запись](03-Documentation/00-Project-Management/IMPLEMENTATION_PROGRESS.md) · [Заказы и вещи](03-Documentation/02-Business-Workflows/ORDER_AND_ASSET_IMPLEMENTATION.md) · [Motion foundation](03-Documentation/03-Design-System/MOTION_FOUNDATION.md).

## Ограничения

Только синтетические development-данные. OWNER REVIEW: конкретные права/поля,100позиций/10000quantity, pages20/max50/offset10000, replay365d и session/rate/retention. Нет прикладного шифрования и независимого production backup/recovery. Обработка/назначение/QC/split/merge/выдача, услуги/цены/налоги/платежи/счета/PDF/фото/почта/портал, SSD/.app/networkserver — следующие отдельные этапы. Готовность модуля не дает допуска настоящих клиентов. Проверки на другом Mac не проводились.

Remote, push и публикации нет. После локального коммита и финального отчета — остановка.
