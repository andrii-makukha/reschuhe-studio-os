# Состояние ReSchuhe Studio OS

Обновлено: 4 ноября 2026, Europe/Berlin.

**STAGE 04 — READY FOR OWNER REVIEW**

Реализован Persistent Customer Workspace B2C/B2B и общая фирменная motion foundation. Фундамент и локальный вход сотрудников Stage03 сохраняются. Следующий этап не начинается.

FINAL PRODUCT: Standalone macOS Application (.app)

NO TERMINAL REQUIRED FOR DAILY USE — требование будущей упаковки.

CURRENT IMPLEMENTATION: Local Development Application / Staff Access + Persistent Customer Workspace / Desktop Packaging Not Implemented

## Реализовано

- Индивидуальные аккаунты сотрудников, Argon2id, серверные отзываемые сессии, роли Admin/Management/Reception/ProcessingEmployee, staff settings и журнал безопасности.
- Сохраняемые B2C/B2B: поиск, создание, карточка, изменение, архив/restore; отдельные постоянные номера, контакты и подразделения организации, явный основной контакт.
- Schema2 в прежней SQLite. Frozen migration1/checksum сохранены; отдельная migration2 с защитой subtype/ownership/FK/циклов. Номер, карточка, command receipt и audit фиксируются атомарно; версии предотвращают потерю чужих правок.
- Поиск POST с Unicode-нормализацией отдельно от отображаемых строк; bounded pagination/sort; предупреждение о совпадениях без автоматического слияния.
- Management: read/create/update/archive, Reception: read/create/update. Admin-only и ProcessingEmployee не получают общий справочник. Проверка выполняется сервером в той же транзакции, включая replay.
- Actor-scoped RAM для форм и поиска, очистка при logout/switch/revoke/storage failure; неизменяемая команда при неподтвержденном результате. DEMO отдельно, выключен по умолчанию, не пишет бизнес-данные.
- Единые фирменные motion tokens, CSS/WAAPI, отменяемые transform-only переходы, reduced motion, без удержания старого PII DOM и snapshot-анимаций.

## Существующие данные

Владелец уже создан: bootstrap1, account1. Повторный bootstrap не нужен. Перед явной миграцией main schema1→2 выполнены два согласованных backup с изолированным restore; первый — при работающем Stage03 preview, второй — после проверенной остановки только нашего процесса. Digest всех восьми staff-таблиц, metadata/dataset/bootstrap, marker bytes и ledger1 сохранены. Integrity ok, FK0, customer0. Повтор migration и CLI вернул existing. Клиентов и новых сотрудников в main не создавали.

Evidence: [baseline](05-Test-Reports/STAGE_04_BASELINE.json), [online backup](05-Test-Reports/STAGE_04_ONLINE_BACKUP.json), [upgrade](05-Test-Reports/STAGE_04_UPGRADE.json). Прежние Stage03 evidence сохранены как исторические.

## Проверки

**PASS:** полный verify-03, exit0:189unit/14files,132browser(66Chromium+66WebKit), typecheck/lint/workspace/build, dev/start/stop main-byte preservation, Secure-cookie roundtrip, actual server restart staff+B2C/B2B/контакты/подразделения/история, missing/corrupt DE/RU. Flaky/skipped0, audit0. Данные/сотрудники main после gate сохранены; customers0. [Полный отчет и52screenshots](05-Test-Reports/STAGE_04_CUSTOMER_FOUNDATION_REPORT.md), [обезличенный результат](05-Test-Reports/STAGE_04_VERIFICATION.json).

Проверенный preview: [127.0.0.1:4317/login](http://127.0.0.1:4317/login), один owned процесс. Существующий аккаунт владельца, обычный повторный вход; bootstrap не нужен. Экран открыт в in-app browser. [Факт запуска](05-Test-Reports/STAGE_04_PREVIEW.json).

[Контрольная запись](03-Documentation/00-Project-Management/IMPLEMENTATION_PROGRESS.md) · [Клиентский контракт](03-Documentation/02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md) · [Motion foundation](03-Documentation/03-Design-System/MOTION_FOUNDATION.md).

## Ограничения

Только синтетические development-данные. OWNER REVIEW: поля/права, поиск и пределы, replay365d/tombstone retention, глубина8, page20/max50/offset10000, session/rate/retention Stage03. Нет прикладного шифрования, независимого production backup/recovery, `.app`, SSD, multi-Mac, заказов/счетов/email/файлов/портала. Готовность модуля не дает допуска настоящих клиентов.

Визуальное утверждение, ручной Safari/VoiceOver, реальный browser zoom и производственный допуск отдельно от автоматизированного WebKit и CSS text scaling. Remote/push/публикации нет.
