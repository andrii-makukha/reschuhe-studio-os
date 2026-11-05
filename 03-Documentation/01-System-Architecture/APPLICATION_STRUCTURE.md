# Структура приложения

## Реализация Stage04 — 04.11.2026

Customer UI/DTO/RAM drafts находятся в `src/customer-workspace`, прикладные SQL/validation/commands — `src/server/customer-workspace`, strict POST transport — `src/server/customer-workspace-http` и один allowlist route. Единая application-migrations цепочка сохраняет frozen001 и добавляет002, общий backup обслуживает обе версии. Второго auth/storage/data-root механизма нет. `src/motion` содержит общие presentation-only primitives; CSS tokens принадлежат продукту и не импортируют публичный сайт.

CustomerWorkspaceProvider находится внутри существующей keyed staff/session boundary: один контекст личности, временные поля и неизменяемые pending commands, без browser PII persistence. React не импортирует SQLite/fs; каждый реальный read/write проходит через сервер. Прежний DEMO остается отдельным источником в памяти, без business adapters.

[Клиентский контракт](../02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md) · [Motion foundation](../03-Design-System/MOTION_FOUNDATION.md).

## Реализация Stage03 — 04.11.2026

Добавлены общие staff DTO/permissions и React-представления в src/staff-access, прикладной staff-сервис в src/server/staff-access и HTTP/DAL guards в src/server/staff-access-http. Один allowlist API route вызывает сервис; React не импортирует SQL/fs. Storage marker/schema/backup остаются в существующих config/database границах. Новые явные CLI staff:prepare/staff:bootstrap не запускаются import/build/GET.

[Полное руководство по доступу сотрудников](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md). Итоговые проверки и факт настройки рабочего набора фиксируются отдельно; этот раздел не объявляет production readiness.


Корень исходного приложения — `01-Application/`. Корень Git — на уровень выше, вся папка `ReSchuhe-Studio-OS/`. Данные не входят в `src/`, `public/` или сборку.

## Границы

| Каталог | Ответственность |
| --- | --- |
| `src/app/` | Стандартные файлы App Router: страницы, layout, стили и обработчики маршрутов. |
| `src/components/` | Интерфейс и взаимодействие с браузером. Компонентам не разрешены прямые файловые операции или SQL. |
| `src/localization/` | Типобезопасные словари, выбор языка, provider и `Intl`-форматирование. |
| `src/customer-workspace/` | Общие customer DTO, формы/списки/карточки и actor-scoped RAM; без SQL/fs. |
| `src/server/customer-workspace/` | Авторизованные customer commands, validation, repository и чистая schema2 DDL. |
| `src/server/customer-workspace-http/` | Strict POST parsing, session-CSRF и server runtime. |
| `src/motion/` | Отменяемое фирменное движение и reduced-motion policy, без владения бизнес-состоянием. |
| `src/staff-access/` | Общие DTO/permissions и клиентский staff UI; без драйвера БД и filesystem. |
| `src/server/staff-access/` | Прикладные операции сотрудников, пароли, sessions, лимиты и чистая SQL-схема. |
| `src/server/staff-access-http/` | Exact-origin/CSRF проверки, HTTP runtime и DAL страниц. |
| `src/server/config/` | Централизованное разрешение корня, dataset marker и dev/test guards. |
| `src/server/storage/` | Проверка путей, операции с каталогами и контролируемые ошибки. |
| `src/server/database/` | SQLite-подключение, явная инициализация, staff migrations/compatibility/backup и live readonly health. |
| `src/server/system/` | Безопасный технический статус без раскрытия путей. |
| `public/` | Только несекретные статические ресурсы, которые разрешено отдавать браузеру. |
| `database/` | Документация и будущая контролируемая схема/миграции; рабочие `.sqlite` сюда не кладутся. |
| `scripts/` | Явные команды инициализации, запуска и проверки. |
| `tests/` | Unit и browser tests; временные хранилища отделены от данных студии. |

Точные существующие пути i18n и файлового слоя указаны в [локализации](../03-Design-System/LOCALIZATION_ARCHITECTURE.md) и [хранении](DATA_STORAGE_FOUNDATION.md). Не создавать еще один параллельный модуль только из-за примерного пути из документации.

Клиентский компонент обращается к ограниченному серверному интерфейсу; сервер валидирует вход, вызывает прикладную операцию, затем адаптер БД или файлов. Файловый слой принимает контролируемый путь внутри корня, а не произвольный путь из HTTP-запроса. Серверные модули не импортируются в клиентский граф. На исторической точке Stage03 были реализованы только staff-команды. Stage04 добавляет клиентский справочник; команды заказов/финансов по-прежнему отсутствуют.

## Расширение

Будущие модули `customers`, `organizations`, `orders`, `assets`, `services`, `processing`, `employees`, `documents`, `finance`, `reports`, `security`, `settings` создаются по отдельным заданиям. Их сейчас не нужно физически заполнять пустыми файлами.

У каждого модуля должна быть небольшая публичная граница: валидированный вход, операция, результат и понятные ошибки. UI не зависит от внутренней таблицы другого модуля. Общие механизмы выделяются после реальной повторной потребности; универсальные файлы со множеством несвязанных задач не допускаются. SQL, файловые операции и React не смешиваются в одном компоненте.

Обычные технические имена английские, kebab-case. Сохраняются стандартные имена `page.tsx`, `layout.tsx`, `route.ts`, `package.json`, `tsconfig.json`, `next.config.ts`. Технические ID и пути не меняются при переключении языка.

## Проверки

Изолированные тесты проверяют правила конфигурации и данных; Playwright проверяет фактическое поведение браузера. Будущие изменения бизнес-данных требуют интеграционных проверок транзакций и миграций с синтетическими данными. Проверки не должны модифицировать настоящую базу студии.

[Технологии](TECHNOLOGY_OVERVIEW.md) · [правила](../00-Project-Management/PROJECT_RULES.md) · [результаты этапа](../../05-Test-Reports/STAGE_00_FOUNDATION_REPORT.md).

## Реализация Stage05/06 — текущие прикладные границы

`src/order-workspace` и `src/server/order-workspace` реализуют Draft/Registered/Assets; strict transport находится в `src/server/order-workspace-http`. Stage06 добавляет `src/service-pricing` (DTO, pure money, UI/RAM), `src/server/service-pricing` (service/repository/validation/schema4) и `src/server/service-pricing-http` (строгий POST). Страница каталога — `src/app/settings/services/page.tsx`, стоимость встроена в существующий заказ. Нового auth-service/DB root/дизайн-системы нет.

`createOrderPricing` — ограниченная серверная граница. Чистый money-calculation общий, SQL/authorizing transaction принадлежат серверу, UI не импортирует fs/SQLite. Общая migration chain требует4 и сохраняет frozen1–3; `services:upgrade` вызывается только явно. Keyed staff boundary объединяет customer/order/pricing RAM; глобальная privacy reset очищает соседние providers. Непрозрачный отказ чтения бизнес-данных или проверки access session скрывает DOM до validated same-context session. Отказ транспорта записи или некорректная квитанция остается unknown с сохраненным commandId/body и видимым exact retry, без немедленной общей блокировки. [Фактический контракт](../02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md).
