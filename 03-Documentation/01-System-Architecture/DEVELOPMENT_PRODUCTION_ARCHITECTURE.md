# Разработка и установленное приложение

## Реализация Stage04 — 04.11.2026

Тот же development dataset явно обновлен1→2 после online backup/restore и остановки только проверенного preview. Существующий owner/bootstrap/учетные данные/история сохранены; повторный bootstrap не нужен. Клиентские fixtures создаются только в изолированных test roots, не в основном наборе. Обновление и повтор: `customers:upgrade`; обычный запуск без миграции/seed. Desktop/production root и независимое recovery по-прежнему не реализованы.

[Клиентский контракт](../02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md) · [доказательство обновления](../../05-Test-Reports/STAGE_04_UPGRADE.json).

## Реализация Stage03 — 04.11.2026

Staff Access принимает только точный соседний development-корень02-Studio-Data и изолированные test-потомки project/.test-work с приватным маркером и совпадающей DB metadata. NODE_ENV не выбирает dataset. Production/неизвестные пути отклоняются до записи; обычный запуск не создает отсутствующую базу. Это реализованный локальный guard, а не SSD migration, production-перенос или desktop process capability.

[Полное руководство по доступу сотрудников](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md). Итоговые проверки и факт настройки рабочего набора фиксируются отдельно; этот раздел не объявляет production readiness.


Дата: 2026-10-15. **STAGE 01 — PROPOSED / OWNER REVIEW.** Это проект архитектуры, не реализованная бизнес-функция.

FINAL PRODUCT: Standalone macOS Application (.app)

NO TERMINAL REQUIRED FOR DAILY USE

CURRENT IMPLEMENTATION: Local Stage04 Staff Access + Persistent Customer Workspace / Schema2 / Existing Owner Configured / Desktop Packaging Not Implemented

| Область | Разработка сейчас | Будущая установленная система |
| --- | --- | --- |
| Код | Desktop/ReSchuhe-Studio-OS/01-Application | Подписанный .app в Applications |
| Данные | Desktop/…/02-Studio-Data, пустые/синтетические | `~/Library/Application Support/ReSchuhe Studio OS/StudioData/` |
| Webview profile | Браузер разработчика | `~/Library/Application Support/ReSchuhe Studio OS/ShellProfile/`, вход в памяти |
| Кэш | .next и node_modules | `~/Library/Caches/ReSchuhe Studio OS/Browser/`, восстанавливаемый |
| Запуск | fnm/npm, порт4317 | Doubleclick, собственное окно, управляемый backend |
| Runtime | Установленный Node24 | Runtime включен; PATH/npm сотруднику не нужны |
| Тесты | Собственная `.test-work` | Запрет любого production root |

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

Production main разрешает macOS-пути до ready и передает StudioData backend по закрытому каналу. Не использовать cwd/.app/resources/downloads как корень рабочих данных. RS_DATA_ROOT сохраняется для разработки; production не доверяет унаследованному произвольному env override.

Предлагается environment.json с environment=development|test|production, datasetId, formatVersion и совпадающая ApplicationMetadata. Отсутствующий production marker/DB вызывает recovery/setup, а не fallback на Desktop. Marker не секрет и сам по себе не защита: нужны canonical path, owner, private permissions, запрет symlink/network/cloud roots, проверка datasetId.

Тестовый runner создает собственный каталог под `.test-work` с test marker, проверяет realpath и отсутствие пересечения с известными development/production roots до открытия SQLite. Guard действует и для RS_DATA_ROOT. Только синтетические fixtures; производственные backup в тесты не импортируются.

Текущие данные на STAGE01 не перемещаются. Будущий перенос: остановка записи → backup и restore rehearsal → защищенный корень → копия с hash → проверка БД/manifest → явное переключение → приемка. Исходная копия не удаляется автоматически. Application Support не исключает Time Machine/стороннее резервирование: оно должно соответствовать политике защиты.

Обновление/удаление .app сохраняет StudioData. Очистка кэша не затрагивает фото/документы. Общей кнопки «сбросить все данные» не предлагается. Разные macOS accounts получают разные Application Support. Базовое предложение — выделенный macOS account студии и персональные входы сотрудников в приложении. /Users/Shared и несколько Mac требуют отдельного решения; сетевой SQLite этим проектом не разрешен.

[Desktop и updates](MACOS_DESKTOP_APPLICATION_ARCHITECTURE.md) · [Защита](../04-Security/DATA_PROTECTION_ARCHITECTURE.md).

[Обзор](../00-Project-Management/ARCHITECTURE_SUMMARY_RU.md) · [Решения](../00-Project-Management/DECISION_LOG.md).
