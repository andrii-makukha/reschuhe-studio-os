# Системная архитектура

## Реализация Stage03 — 04.11.2026

После Stage02 реализован отдельный Staff Access Foundation: UI→ограниченный HTTP/DAL→staff service→guarded SQLite. Схема1 и verified backup относятся только к учетным записям/доступу; бизнес-domain ниже остается PROPOSED. Первый администратор требует локального скрытого ввода; .app/process capability/SSD/production и допуск настоящих клиентов не реализованы. Следующий раздел сохраняет исторический аудит Stage00 commitff57b10, а не текущее утверждение об отсутствии auth.

[Полное руководство по доступу сотрудников](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md). Итоговые проверки и факт настройки рабочего набора фиксируются отдельно; этот раздел не объявляет production readiness.


Дата: 2026-10-15. **STAGE 01 — PROPOSED / OWNER REVIEW.** Это проект архитектуры, не реализованная бизнес-функция.

## Проверенный фундамент

Исследован commit `ff57b10`: Next.js16.4.1, React19.3.1, TypeScript6.0.3 strict, Node24.19.0, better-sqlite3 13.0.3 и Drizzle0.45.4. Сохраняются исходники и lockfile. На исторической точке Stage00 были реализованы только стартовый экран, DE/RU, локальные шрифты, loopback, защитные заголовки, проверки путей и пустая SQLite. Авторизации, заказов, backup, .app и обновлений на той точке не было; актуальное staff-дополнение Stage03 описано выше. Production build обозначает режим Next, а не допуск к работе с реальными клиентами.

| Часть STAGE00 | Вывод аудита | Будущее развитие |
| --- | --- | --- |
| App Router / React / локальный Onest | Сохранить | Подписанная desktop-оболочка и серверный runtime |
| server-only / RS_DATA_ROOT | Сохранить | Контекст окружения вместо зависимости от cwd |
| FK/WAL/FULL/busy timeout | Сохранить | Менеджер соединения и бизнес-транзакций |
| Health через снимок закрытой базы до16MiB | Сохранить в текущем фундаменте | Для активной БД нужен иной health через connection manager |
| Host/Origin и 127.0.0.1 | Первый защитный слой | Сотрудник, capability, CSRF и права каждой команды |
| local-server.mjs /4317–4319 | Разработка и тесты | Управление запуском/готовностью/остановкой из .app |
| CSP unsafe-inline | Не основание переписывать Stage00 | Nonce/hash и проверка production CSP перед запуском бизнеса |
| Проверка symlink/hardlink | Сохранить | Безопасный импорт, лимиты и повторная проверка файлов |

Критической причины переписывать фундамент на STAGE01 не обнаружено. Неизвестные уязвимости и будущие сценарии этим выводом не исключены.

## Модульный монолит на одном Mac

UI вызывает прикладные команды. Команда проверяет сотрудника, разрешение, входные данные, expectedVersion и commandId. Domain содержит правила независимо от React и Drizzle. Repository делает короткую SQLite-транзакцию. Storage, PDF, печать и backup — отдельные адаптеры. Произвольные SQL, filesystem и shell из renderer запрещены.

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

Границы: Customers, Organizations, Orders, Assets, Processing, Documents, FinanceReferences, Identity, StorageJobs, Backup и DesktopLifecycle. Один владелец write connection. Декодирование фото, PDF и копирование выполняются вне транзакции. Worker тяжелой обработки получает ограниченный ввод/вывод без БД и сети по умолчанию.

## Контракт команды

`commandId + payload + expectedVersion` → session/permission → validation → BEGIN IMMEDIATE → idempotency lookup → guards → состояние + события + задачи → COMMIT → подтверждение UI. Actor берется из серверной сессии. Потерян ответ — повтор с тем же ключом; другой payload под тем же ключом отклоняется. «Сохранено» появляется только после commit, «файл готов» — после проверки байтов и commit ready.

Current-state таблицы дополняются неизменяемыми фактами (`OrderAccepted`, `LotSplit`, `TreatmentCompleted`, `HandoverRecorded`) и snapshots. Полное event sourcing не предлагается: восстановление не должно зависеть от нового проигрывания произвольных старых обработчиков. Технический log не заменяет audit trail.

800 пар/месяц — плановое предположение владельца, не измеренная пропускная способность. Нужны будущие испытания на синтетическом многолетнем наборе: поиск, прием, очереди, фото, PDF, backup/restore. Цели задержек и объем диска определяются после замеров; результаты STAGE00 не доказывают эту нагрузку.

**IMPLEMENTED:** фундамент. **PROPOSED:** бизнес-контракты. **EXPERIMENT VERIFIED:** только перечисленные в отчете эксперименты. **NOT VERIFIED:** установленная .app, native desktop, печать и работа реальных сотрудников.

[Домен](DOMAIN_MODEL.md) · [SQLite](DATABASE_ARCHITECTURE.md) · [Desktop](MACOS_DESKTOP_APPLICATION_ARCHITECTURE.md) · [Окружения](DEVELOPMENT_PRODUCTION_ARCHITECTURE.md).

[Обзор](../00-Project-Management/ARCHITECTURE_SUMMARY_RU.md) · [Решения](../00-Project-Management/DECISION_LOG.md).
