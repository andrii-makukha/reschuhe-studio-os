# Журнал архитектурных решений

Дата основания: 2026-10-14. Статус записей ниже: принятые инженерные решения STAGE 00 в пределах задания владельца. Производственное использование и начало следующего этапа требуют отдельной проверки владельца.

| ID | Решение и основание | Граница / последствие |
| --- | --- | --- |
| ADR-001 | Один корень на Desktop с пятью понятными направлениями. | Никаких частей продукта в других проектах; возможная синхронизация Desktop требует отдельной подготовки реальных данных. |
| ADR-002 | Сохранить совместимую установленную ветку Node.js 24 LTS. | Рабочую среду не переустанавливать без необходимости; конкретный patch фиксируется в отчете Mac, обновления безопасности проверяются отдельно. |
| ADR-003 | Next.js App Router + React + TypeScript strict. | Один локальный Node-процесс, явные серверные границы; static export не подходит будущим серверным операциям. |
| ADR-004 | SQLite через better-sqlite3; Drizzle для типизированного слоя. | Один Mac и небольшие транзакции; не сетевой файловый сервер. Бизнес-схема отложена до следующего задания. |
| ADR-005 | `RS_DATA_ROOT` централизует путь данных. | По умолчанию соседний `02-Studio-Data/`; рабочие данные можно перенести конфигурацией после безопасной подготовки, без переписывания бизнес-кода. |
| ADR-006 | Инициализация хранилища отдельной командой. | Сборка и импорт модулей не меняют данные. Миграций бизнес-схемы на STAGE 00 нет. |
| ADR-007 | Явный loopback `127.0.0.1`; порт 4317, браузерный тестовый порт 4318, проверка жизненного цикла 4319. | Только этот Mac; никакого LAN, туннелей, внешнего API и публичной регистрации. |
| ADR-008 | Два локальных типобезопасных словаря, DE по умолчанию и fallback. | Только несекретный язык хранится в браузере; даты/числа/EUR через `Intl`, зона `Europe/Berlin`. |
| ADR-009 | Tailwind v4 + собственные брендовые CSS-токены; шрифты локально. | Нет CDN во время работы и переноса рекламного CSS. Официальный SVG ожидается от владельца. |
| ADR-010 | Vitest для изолированных модулей; Playwright для сценариев браузера. | Результаты фиксируются по реальному запуску, все проверки собирает `npm run verify`. |
| ADR-011 | Авторизация, резервное копирование и прикладное шифрование проектируются позднее. | Пока запрещены настоящие клиентские данные; этот технический фундамент не является производственным допуском. |
| ADR-012 | Локальный Git в корне без remote и push. | Данные, секреты, сборка и зависимости исключены; Git сохраняет код, но не заменяет резервное копирование студии. |
| ADR-013 | TypeScript 6.0.3 + ESLint 10, typescript-eslint и React Hooks. | TS7 не поддерживается текущим typescript-eslint; Next ESLint preset удален из-за непатченной braces-зависимости. Доступность проверяется axe в браузере. Не используются --force или отключение проверок. |
| ADR-014 | Консервативная проверка закрытой SQLite через снимок в памяти. | Открытие WAL readonly может создать sidecar-файлы. Stage 00 health не изменяет диск, принимает базу до 16 MiB без непустого журнала. Для активной будущей базы нужен менеджер соединений. |

Альтернативы: облачная БД и hosted backend отвергнуты для STAGE 00 из-за обязательной локальной работы; Electron/Tauri пока не добавлены, потому что доступ через браузер уже удовлетворяет заданию; ORM не должен становиться обходом явного SQL-проектирования и миграций.

[Официальные источники](../01-System-Architecture/OFFICIAL_SOURCES.md) · [технологии и ограничения](../01-System-Architecture/TECHNOLOGY_OVERVIEW.md) · [правила](PROJECT_RULES.md).

## STAGE 01 — Core Product & Operational Architecture

15.10.2026. Требование владельца утверждено самим заданием: **FINAL PRODUCT: Standalone macOS Application (.app)**; **NO TERMINAL REQUIRED FOR DAILY USE**. **CURRENT IMPLEMENTATION: Architecture Planned / Desktop Packaging Not Implemented**. Технологические и продуктовые решения ADR-015–031 ниже имеют статус **PROPOSED**, не утверждены агентом. ADR-001–014 описывают исторически реализованный STAGE00; браузерный запуск и порты относятся к разработке, не конечному повседневному продукту.

### ADR-015 — Общая модель B2C и B2B · PROPOSED

- Проблема: Разные реквизиты должны использовать общие заказы и плательщиков.
- Альтернативы: Полностью раздельные модели; одна широкая таблица; общий account с subtype.
- Выбранное предложение: CustomerAccount и отдельные PrivateCustomer/Organization1:1.
- Основание: Обычные FK сохраняются без смешения обязательных полей.
- Преимущества: Единый поиск и стабильные связи.
- Ограничения: Нужны guards для соответствия subtype.
- Риски: Несогласованность двух связанных строк.
- Последствия: UUID — ключ, K/ORG — постоянный видимый номер; merge контролируется.

### ADR-016 — Иерархия организаций · PROPOSED

- Проблема: Площадка и команда не всегда самостоятельные юридические лица.
- Альтернативы: Только текстовые названия; произвольный граф; Locations и дерево Units.
- Выбранное предложение: Organization с площадками и ациклическими подразделениями.
- Основание: Отражает юридическую принадлежность и работу нескольких команд.
- Преимущества: Одна карточка компании с понятными областями контактов.
- Ограничения: Циклы и принадлежность проверяются транзакционно.
- Риски: Переименование может исказить старые документы без snapshots.
- Последствия: Архивирование вместо удаления; снимок структуры в заказе.

### ADR-017 — Индивидуальные и групповые изделия · PROPOSED

- Проблема: Частичная работа должна сохранять количество и цену.
- Альтернативы: Каждая пара обязательна как Asset; общий счетчик; OrderItem + WorkLot.
- Выбранное предложение: Коммерческая позиция и однородные активные рабочие партии.
- Основание: Разделение физической работы не создает новых коммерческих позиций.
- Преимущества: Смешанные 5+25, готовность 22/30, частичная выдача.
- Ограничения: Split/merge и наследование обработки требуют строгих правил.
- Риски: Двойной учет retired родителей и детей.
- Последствия: Atomic lineage, проверка leaf sum, merge только при совместимом scope.

### ADR-018 — История физической пары · PROPOSED

- Проблема: Один визит не равен постоянной идентичности вещи.
- Альтернативы: Новая вещь при каждом визите; угадывание по бренду; подтвержденный Asset.
- Выбранное предложение: Asset и отдельные OrderItem/WorkLot каждого визита.
- Основание: Сохраняет приемные факты и повторное обслуживание.
- Преимущества: Независимые фото, услуги и сотрудники разных обращений.
- Ограничения: Требуются подтверждение идентичности и маркировка.
- Риски: Ложное соединение одинаковых моделей.
- Последствия: Явная связь, correction events и отдельная история владельцев.

### ADR-019 — Транзакционные номера · PROPOSED

- Проблема: Повторный запрос не должен создавать второй заказ.
- Альтернативы: MAX+1; счетчик браузера; Sequence и idempotency.
- Выбранное предложение: BEGIN IMMEDIATE, Sequence и IdempotencyRecord в одном commit.
- Основание: Номер, заказ и ответ сохраняются вместе.
- Преимущества: Раздельные год/сегмент, отмененные номера не переиспользуются.
- Ограничения: Значимые ключи повторов сохраняются вместе с историей.
- Риски: Потеря ответа и ошибочные системные часы.
- Последствия: Draft без номера; счет имеет отдельную последовательность.

### ADR-020 — Конкурентные действия · PROPOSED

- Проблема: Два сотрудника могут одновременно выбрать одну пару.
- Альтернативы: Блокировка UI; длительная транзакция; constraints и version.
- Выбранное предложение: Короткая транзакция, optimistic version и partial UNIQUE claim.
- Основание: Проверка работает для всех окон и процессов.
- Преимущества: Одно активное назначение на партию и операцию.
- Ограничения: SQLite допускает одного писателя; retry ограничен.
- Риски: Busy и устаревшее представление интерфейса.
- Последствия: Повтор всей идемпотентной команды или явный конфликт.

### ADR-021 — Исторические цены · PROPOSED

- Проблема: Новый прайс не должен менять принятые условия.
- Альтернативы: Живая ссылка на цену; копии каталога; версионированный snapshot.
- Выбранное предложение: Catalog/PriceList/Agreement и OrderServiceSnapshot.
- Основание: Фиксируется конкретная согласованная редакция.
- Преимущества: Точные центы и воспроизводимый расчет.
- Ограничения: Налоговый профиль и округление проверяет специалист.
- Риски: Суммирование всех прежних revisions удвоит итог.
- Последствия: Считать только действующую revision; изменения согласовываются.

### ADR-022 — Фото обслуживания · PROPOSED

- Проблема: Новые снимки не должны заменять старые.
- Альтернативы: public; BLOB в базе; приватные immutable files.
- Выбранное предложение: Media привязано к OrderItem, байты к FileVersion.
- Основание: Сохраняется контекст визита и фаза съемки.
- Преимущества: История оригиналов и previews с hash.
- Ограничения: Нужны бюджет диска и безопасный декодер.
- Риски: Вредоносный файл, лишний EXIF, случайный overwrite.
- Последствия: Лимиты, проверка MIME/декодирования, приватная выдача по ID.

### ADR-023 — Файловые операции · PROPOSED

- Проблема: SQLite не может откатить создание файла.
- Альтернативы: Сначала файл без учета; сначала DB без повтора; durable FileJob.
- Выбранное предложение: Pending/error/ready, staged publication и reconciliation.
- Основание: Каждый промежуточный сбой становится обнаруживаемым.
- Преимущества: Повтор после crash не дублирует результат.
- Ограничения: Согласованность достигается протоколом, а не одной транзакцией.
- Риски: Crash между rename и commit ready.
- Последствия: Leases, idempotency, hash и карантин orphan файлов.

### ADR-024 — Локальный вход и роли · PROPOSED

- Проблема: Loopback не определяет полномочия сотрудника.
- Альтернативы: Без входа; облачный auth; локальные credentials и RBAC.
- Выбранное предложение: Argon2id, серверная сессия, permissions и process capability.
- Основание: Основная работа остается offline, команды проверяет backend.
- Преимущества: Отзыв сессий, деактивация и аудит.
- Ограничения: Не защищает от администратора ОС или активного malware.
- Риски: Кража сессии, CSRF и неконтролируемый экспорт.
- Последствия: Матрица ролей, ограниченный IPC и безопасное хранение секретов.

### ADR-025 — Electron и альтернативы · PROPOSED

- Проблема: Конечный продукт должен быть самостоятельной macOS .app с Next SSR.
- Альтернативы: Electron; Tauri/Node sidecar; Swift/WKWebView; PWA.
- Выбранное предложение: Предварительно Electron; сравнить отдельный Node и utilityProcess.
- Основание: Сохраняет серверную основу и дает native dialogs/print API.
- Преимущества: Меньше переноса прикладной логики между языками.
- Ограничения: RAM, размер и Electron native loading еще не измерены.
- Риски: Packaging complexity и регулярные security updates.
- Последствия: Feasibility spike до фиксации; Node-API10 не означает обязательный rebuild.

### ADR-026 — Управляемый backend · PROPOSED

- Проблема: Доступный порт и строка Ready не доказывают доверенный backend.
- Альтернативы: Неавторизованный фиксированный порт; PORT0; supervised loopback.
- Выбранное предложение: Private IPC bootstrap, явный 127.0.0.1, bounded bind retry и capability.
- Основание: Не отправлять секрет чужому listener; не доверять stdout readiness.
- Преимущества: Изоляция renderer, employee auth, CSRF и sender guards.
- Ограничения: Lifecycle adapter standalone требует отдельного исследования.
- Риски: Перехват порта и утечка секрета.
- Последствия: Fail closed при exit; не передавать секреты в env/argv/URL; не убивать чужие процессы.

### ADR-027 — Производственные данные · PROPOSED

- Проблема: Установленная программа не должна зависеть от Desktop или bundle.
- Альтернативы: Данные внутри.app; Desktop; Application Support.
- Выбранное предложение: StudioData отдельно от ShellProfile и cache.
- Основание: Обновление и удаление программы не удаляют историю.
- Преимущества: Стабильный datasetId и понятный путь.
- Ограничения: Синхронизация и режим macOS accounts требуют проверки.
- Риски: Ошибочный root и молчаливое создание пустой DB.
- Последствия: Production marker, guards, безопасный перенос только в будущем этапе.

### ADR-028 — Обновления · PROPOSED

- Проблема: Возврат binary не отменяет уже записанные новые данные.
- Альтернативы: Автоматический overwrite; unsigned package; подписанное управляемое обновление.
- Выбранное предложение: Сначала manual signed/notarized package с compatibility gate.
- Основание: Разделяет поставку программы и миграцию базы.
- Преимущества: Проверяемый источник и предварительный backup.
- Ограничения: Developer ID, notarization и installer пока не проверены.
- Риски: Несовместимая схема и потеря операций при restore старой копии.
- Последствия: Expand/contract; запрет автоматических down migrations.

### ADR-029 — Резервирование · PROPOSED

- Проблема: SQLite и файлы должны образовывать согласованную копию.
- Альтернативы: Копия живой.db; только Time Machine; managed snapshot.
- Выбранное предложение: Online backup, manifest immutable files, pins и шифрованная внешняя копия.
- Основание: Проверяются состав и возможность восстановления.
- Преимущества: Явные этапы копирования, decrypt и restore.
- Ограничения: RPO/RTO и емкость требуют измерений и бюджета владельца.
- Риски: Потеря ключа, неполная копия, устаревший privacy ledger.
- Последствия: Предложены RPO4h/RTO4h, ротация и drill; сроки не утверждены.

### ADR-030 — Будущий портал · PROPOSED

- Проблема: Внутренние заметки не должны попасть в клиентский паспорт.
- Альтернативы: Прямой SQLite; общий DTO; отдельная allowlist projection.
- Выбранное предложение: Отдельная одобренная проекция с opaque external ID.
- Основание: Публикуются только явно выбранные поля.
- Преимущества: Новые внутренние поля по умолчанию не раскрываются.
- Ограничения: Портал, его auth и облачная модель не реализованы.
- Риски: Случайная сериализация внутренних данных.
- Последствия: Default deny; отдельный контракт публикации в будущем этапе.

### ADR-031 — Документы и независимая касса · PROPOSED

- Проблема: Заказ, счет, платеж и фискальное доказательство имеют разный смысл.
- Альтернативы: Касса внутри OS; обычный PDF как e-invoice; независимая E-Kasse.
- Выбранное предложение: Версии операционных документов, будущий invoice ledger и отдельная E-Kasse.
- Основание: Сохраняется заданная граница ответственности.
- Преимущества: Нет повторного учета аванса или фиктивного чека.
- Ограничения: Шаблоны и налоговый профиль проверяются специалистом.
- Риски: Юридическое значение определяется содержанием, а не названием документа.
- Последствия: Отдельные номера, snapshots, формальные корректировки и legal review.

Подробные контракты: [ARCHITECTURE_SUMMARY_RU](ARCHITECTURE_SUMMARY_RU.md). Проверки: [отчет STAGE01](../../05-Test-Reports/STAGE_01_ARCHITECTURE_REPORT.md).


## STAGE 02 — Operational UI Foundation & Application Shell

04.11.2026. Владелец отдельно разрешил начать Stage 02 после разбора PROMPT 003 и уточнения критериев. Это разрешение охватывает интерфейсный фундамент, а не автоматическое утверждение всех PROPOSED-правил Stage 01. Фактический результат и проверки фиксируются в [отчете Stage 02](../../05-Test-Reports/STAGE_02_UI_FOUNDATION_REPORT.md).

### ADR-032 — Постоянная оболочка и изолированный DEMO · IMPLEMENTED / OWNER REVIEW

- Проблема: Одни пустые страницы не проверяют пригодность рабочего интерфейса; фиктивные бизнес-мутации создают ложную готовность и выбрасываемый код.
- Альтернативы: Только заглушки; полноценный фиктивный backend; малый read-only синтетический источник и связанные переходы.
- Выбранное решение этапа: Один AppShell в layout, типизированный реестр маршрутов и явно включаемый DEMO в памяти без SQLite/fs/write adapters.
- Основание: Уточнение задания владельцем требует повторный B2C, B2B 5+25, готовность 22/30, сохранение ввода при DE/RU и возврат к списку, сохраняя запрет настоящих бизнес-операций.
- Преимущества: Проверяемая композиция/навигация без изменения данных; источник можно заменить реальным ограниченным read model на профильном этапе.
- Ограничения: Перезагрузка может сбросить демонстрационный ввод; нет авторизации, реальных заказов, счетов, почты и desktop packaging.
- Риски: DEMO можно принять за данные студии или planned-состояние за отсутствие прав.
- Последствия: DEMO выключен по умолчанию и обозначен постоянно; capability и будущие permissions раздельны; тесты сохраняют гарантии Stage 00 и проверяют отсутствие изменений хранилища. Счета/коммуникация — подтвержденные направления, текущая реализация только planned UI и [scope](../02-Business-Workflows/INVOICING_AND_COMMUNICATION_SCOPE.md).

[UI-контракт](../03-Design-System/STUDIO_OS_UI_IMPLEMENTATION.md) · [текущий статус](../../PROJECT_STATUS.md).

### ADR-033 — Закрытие review и фиксация интерфейсного фундамента · IMPLEMENTED

04.11.2026, по прямому заданию владельца.

- Проблема: глобальный контекст возврата, контраст при resize, формы количества и уязвимый minimatch мешают надежному развитию.
- Альтернативы: переписать оболочку; оставить дефекты до бизнес-модулей; адресно исправить и проверить.
- Решение: явный allowlist-контекст перехода, самостоятельные dialog-стили, централизованные plural rules и pinned security override minimatch11.0.1.
- Основание: исправить наблюдаемое поведение с сохранением проверенного каркаса и данных.
- Преимущества: Back/Forward корректны, интерфейс читаем, языковые формы едины, audit0.
- Ограничения: DEMO остается volatile, auth и реальные бизнес-команды на этой точке еще не реализованы.
- Риски: override major требует проверки после будущего изменения инструментов; query не должен становиться авторизацией.
- Последствия: отдельный локальный commit фундамента,68unit/19browser и полныйverifyPASS; только после него начинается STAGE03, отдельно разрешенный владельцем.

## STAGE03 — Staff Access Foundation · IMPLEMENTED / OWNER REVIEW

04.11.2026. Владелец явно поручил после отдельной фиксации четырех исправлений Stage02 реализовать индивидуальные аккаунты и иерархию сотрудников. Это разрешение не утверждает производственные и бизнес-политики Stage01.

### ADR-034 — Единый серверный модуль доступа и явная граница окружения

- Решение: UI→Route Handler→staff-access-service→guarded SQLite. Общий типизированный контракт DTO/permissions не импортирует серверные секреты. Каждая защищенная страница и операция проверяет действующую сессию и полномочия независимо от меню/layout.
- Schema1:8 auth-таблиц+application_metadata/schema_migrations. Явные version/checksum/transactions,FK,WAL,FULL,busy5s. Только явная backup→изолированное восстановление→marker→migration, никакого seed/build/GET/bootstrap при рендере. Test/development разделены физически и маркером; неизвестные/production roots закрыты.
- Альтернатива: все 59 сущностей и бизнес-backend сейчас; отвергнута как лишняя/неразрешенная. Домен клиентов, заказов, финансов и .app остается будущим.
- Последствие: отдельный фасад сервиса пригоден для будущего доверенного установщика `.app`; текущая CLI не становится ежедневным UX.

### ADR-035 — Argon2id, непрозрачные серверные сессии и CSRF

- Зависимость: argon2@0.45.2, MIT, поддерживаемая native-реализация; Node24.19/macOS arm64 фактически проверены. Argon2id64MiB,t3,p1,16-byte salt,32-byte hash;15–128 Unicode-символов без trim/normalization, очевидно слабые варианты запрещены. Измерение на этом Mac: hash86–103ms,verify87–98ms (несколько серий, [последний замер](../../05-Test-Reports/STAGE_03_PASSWORD_BENCHMARK.json)).
- Стандартные Node randomBytes/HMAC/SHA256 используются для случайных 32-byte токенов, session digest и CSRF, не для быстрого хеша паролей. Самодельный алгоритм шифрования не вводится.
- Cookie: HttpOnly/Secure/Strict/Path=/, host-only; фактический Secure roundtrip HTTP127 проверен Chromium+WebKit. За LAN/HTTPS/.app это правило автоматически не переносится. CSRF/login-cookie challenge, точный Host/Origin,16KiB actual body limit и safe redirect закрывают browser-контур. NextRequest нормализует внутренний URL127→localhost; rawHost остается строго 127:port.
- Сессия связана с dataset/employee/auth-version/runtime epoch. Logout/password/roles/deactivation/restart отзывают доступ. DEVELOPMENT DEFAULT / OWNER REVIEW: idle15min,absolute8h,recent-auth5min,8account-attempts/5min,global60/min,2durablehashleases. Пустые/неактивные логины используют сопоставимую slow-verification ветку; polling не продлевает idle.
- Техническая очистка при credential-операциях:90d audit,30d command replay,7d expired/revoked sessions; не production retention. GET ничего не чистит. MacOS-владелец не считается противником, от которого эта схема защищает диск.

### ADR-036 — Индивидуальные аккаунты и минимальные полномочия

- Admin управляет сотрудниками и журналом; Management видит бизнес-разделы; Reception — приемка/клиенты/заказы/документы/коммуникация; ProcessingEmployee — обработка. Обзор/свой профиль общие. Роли можно явно сочетать, технический Admin не получает финансы автоматически.
- Bootstrap только локальный hidden-input CLI, первая запись+завершение атомарны, повтор не перезаписывает; первый владелец EXPECTS LOCAL SETUP. Нет заводского пароля/публичной регистрации/recovery-backdoor.
- Временный пароль нового сотрудника меняется до обычной работы. Staff-mutations требуют recent auth и версии; commandId не дублирует запись/аудит; last-ready-Admin guard транзакционен. Изменение роли/активности отзывает все сессии, ID/история сохраняются.
- UI-контекст привязан к session contextId; смена личности очищает volatileDEMO/drafts и перепроверяет серверный payload. Старые GET не удаляют cookie нового входа. Собственный язык сохраняется серверной командой, в браузере только pre-login предпочтение языка.
- Не утверждены для production: окончательная матрица бизнес-данных/назначений, session/rate/retention policy, recovery, audit export, encrypted storage/independentbackup, trusted process launcher и .app.

Фактическая реализация и источники: [руководство](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md). Проверки и остаточные ограничения: [отчет Stage03](../../05-Test-Reports/STAGE_03_STAFF_ACCESS_REPORT.md).


## STAGE04 — Persistent Customer Workspace + Motion Foundation · IMPLEMENTED / OWNER REVIEW

04.11.2026. Основание: PROMPT005 и отдельное требование владельца о фирменной общей анимационной основе. Полный модуль клиентов разрешен на синтетическом development-наборе; заказы/финансы/.app не разрешены этим этапом.

### ADR-037 — Одна миграционная цепочка и сохранение существующего владельца

- Решение: frozen migration1 вынесена без изменения SQL/checksum, latest schema2 добавляет8customer tables. Единственный metadata singleton с прежним CHECK(schema_version=1) контролируемо перестраивается внутри транзакции, с проверкой всех сохраняемых полей до замены. Staff rows не пересоздаются.
- Требования SQLite применяются явно: FK на каждом соединении, составные ownership FK, deferred обратные subtype FK, единственный subtype, immutable UUID/kind/number и cycle triggers. Schema compatibility/ledger fail closed; GET/build/import ничего не мигрируют.
- Main update: online SQLite backup/restore до остановки owned preview, второй backup/restore после остановки; затем explicit upgrade. Существующий owner1/bootstrap1/пароль/роли/locale/история/dataset сохранены по digest всех8staff tables. Повтор existing; main customers0. Эти факты заменяют устаревшее EXPECTS LOCAL SETUP как текущий статус, не переписывая исторический отчет Stage03.
- Ограничение: retained same-Mac backup страхует миграцию, не заменяет независимый production recovery. Источники: [SQLite backup](https://www.sqlite.org/backup.html), [foreign keys](https://www.sqlite.org/foreignkeys.html), [transactions](https://www.sqlite.org/lang_transaction.html).

### ADR-038 — Проверяемая команда клиента, версии и минимальные полномочия

- Решение: единый customer-service использует auth guard на том же соединении и в той же транзакции.8permissions для B2C/B2B read/create/update/archive; Management все, Reception безarchive, технический Admin и ProcessingEmployee без общего справочника. Role union явный; Admin, способный менять роли, остается доверенным оператором.
- UUID отдельно от постоянных K-/ORG-номеров; отдельные counters, минимум6цифр без годового сброса. Аккаунт+subtype+receipt+event атомарны. Любая child mutation увеличивает aggregate version; child updates/archive требуют обе версии.
- Commands scoped actor+ID, UUIDv4, operation+normalized payload digest; прежний receipt возвращается после актуальной авторизации/ownership, без повторной проверки уже успешно примененной старой version. Другой payload конфликтует.365d безопасный replay, затем COMMAND_EXPIRED; техническая auth30d cleanup не удаляет business commands. В receipt/history нет полного PII payload snapshot; tombstone retention до отдельного утверждения не сокращается автоматически.
- Update — PATCH: пропущенное поле сохраняется, explicit null очищает; адрес объединяется по присутствующим полям. Дубли показывают кандидатов по имени/контактам; отдельное создание только осознанное, без merge/global uniqueness.
- Поиск серверный, Unicode normalization для индексов отдельно от исходного текста, POST body/no URL/no browser persistence, limit20/max50/offset10000. Child IDs и parent/unit всегда ограничены организацией, глубина8. Primary contact назначается явно; archive не удаляет связи и отдельные child statuses.
- OWNER REVIEW: все перечисленные продуктовые пределы/права/retention — инженерные defaults. Источники: [OWASP authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), [SQLite expressions](https://www.sqlite.org/lang_expr.html).

### ADR-039 — Фирменное движение и простой рабочий маршрут

- Решение: существующие Onest/палитра/controls + три слоя motion tokens и native CSS/Web Animations API. Общие feedback/enter/exit/workspace intent, короткие transform-only движения и спокойная фирменная направляющая. Новых motion/framework dependencies не добавлено: для этих эффектов native API достаточен.
- Reduced motion отменяет активное движение и дает статическое состояние. Новый переход отменяет предыдущий; application state, focus, close и commit не ждут animationend. Текст/фон остаются непрозрачными; success только после подтвержденного server commit.
- Закрытые PII не анимируются на выходе и не удерживаются в старых DOM/snapshots. View Transition/exit-presence не применяются к данным или auth boundaries. Это ограничение конкретной модели приватности, не утверждение о небезопасности библиотек вообще.
- Основной маршрут: найти→при необходимости создать→сохранить→карточка→правка. Формы inline в main сохраняют доступ к единому DE/RU, навигации и выходу. Dirty link navigation подтверждается; Browser Back сохраняет текущий actor-scoped RAM draft и предлагает возврат без перехвата внутренних history API Next. Reload может потерять ввод. Security reset не задерживается предупреждением.
- Источники: [Web Animations API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Animations_API), [Animation.cancel](https://developer.mozilla.org/en-US/docs/Web/API/Animation/cancel), [View Transition lifecycle](https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API/Using). Конкретные правила: [MOTION_FOUNDATION](../03-Design-System/MOTION_FOUNDATION.md).


04.11.2026, закрытие Stage04: verify-03 полностью PASS,189unit/132browser, restart/cookies/missing+corrupt и main bytes/mtime. Native source hash после gate совпал, owner1/bootstrap1/customer0 сохранены. Прежние gates/failures не удалены, условия диагностики описаны в [отчете](../../05-Test-Reports/STAGE_04_CUSTOMER_FOUNDATION_REPORT.md). Дополнительно закрыты pre-hydration interaction gap и invalidation видимой карточки после conflict reload. Client readiness использует одинаковый false server/initial snapshot и true client snapshot по [React useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore#adding-support-for-server-rendering). Это presentation readiness, не источник полномочий. Итоговый статус — READY FOR OWNER REVIEW; не production-data approval.


## STAGE05 — Orders & Asset Identity · IMPLEMENTED / OWNER REVIEW

04.11.2026. Основание: PROMPT006 владельца. Разрешены synthetic persistent drafts и внутренняя регистрация; production processing/цены/выдача/файлы/SSD/.app не входят.

### ADR-040 — Registered перед коммерческим Accepted

- Draft остается без окончательного номера. Добавлен отдельный канонический этап Registered: RS/AS и приемный снимок существуют, но услуги/стоимость/коммерческое согласие еще не настроены. Он предшествует будущему Accepted. Оставить номерной заказ в Draft противоречило бы исходному инварианту, а назвать его Accepted создало бы ложный коммерческий смысл.
- Asset — физическая единица, OrderItem — область визита, WorkLot — начальная операционная партия. Новые индивидуальные вещи получают AS при регистрации; группы AS не получают. Повтор требует явного совпадения физической вещи и same-customer scope. ActiveAssetVisit защищен PK(asset_id), без служебного release API.

### ADR-041 — Атомарная регистрация и неизменяемый просмотр

- Схема3 добавляет8таблиц без перестройки существующих18. Frozen migrations1/2 сохраняют SQL/checksums. Явный upgrade обязан выполнить online backup и isolated restore, сверить прежние строки и metadata/ledger; автоматические миграции при GET/import/build запрещены.
- Каждая небольшая команда использует actor+commandId+нормализованный digest, expectedVersion и минимальную квитанцию. Повтор365d требует свежих полномочий; известный истекший ID не превращается в новую команду. Другой commandId у уже зарегистрированного Draft возвращает существующий результат.
- Регистрация в одном BEGIN IMMEDIATE: свежие permissions, версии/relations, active customer/units/contact/assets, review digest, RS/AS counters, immutable snapshot, начальные WorkLot, active holds, event и receipt. Серверный год Europe/Berlin, sequence C/B по году; AS глобален. Сбой откатывает весь набор.
- Календарные даты YYYY-MM-DD хранятся без UTC-конверсии; неизвестное null. Сводка показывает одну дату/диапазон/неполное покрытие, пары и штуки раздельно. Живые клиентские данные и зафиксированный снимок имеют отдельные представления.
- Конкретные permissions orders read/create/update/register и assets read/select — Management/Reception. Технический Admin и ProcessingEmployee общего доступа не имеют. Пределы100позиций/10000quantity/страницы20,max50/replay365d — DEVELOPMENT DEFAULT / OWNER REVIEW.


04.11.2026, закрытие Stage05: main schema2→3 после online backup/isolated restore, все18прежних таблиц/metadata/ledger1/2 сохранены; повтор existing. Финальный verify-02 exit0,233unit/174browser, actual restart/cookies/missing+corrupt и main bytes/mtime PASS, audit0.159source files до/после gate совпали. Три P2UI при независимом аудите исправлены и проверены в обоих браузерах: pending/unknown command retention, доступный recovery после remount и запрет скрытого RAM-ввода во время review. Код после gate не менялся. [Полный отчет](../../05-Test-Reports/STAGE_05_ORDER_ASSET_REPORT.md). Один локальный preview4317, существующий владелец сохранен; реальные данные и следующий этап не разрешены этим закрытием.

## STAGE06 — Services, Order Pricing & Commercial Acceptance · READY FOR OWNER REVIEW

05.11.2026. Основание: PROMPT007 владельца. Только synthetic development; статусы Stage03–05 сохраняют исторические даты и не означают owner approval. Окончательный gate/статус — в [отчете Stage06](../../05-Test-Reports/STAGE_06_SERVICES_PRICING_REPORT.md).

### ADR-042 — Один коммерческий проект и первый Accepted на исходном intake

- Решение: отдельные CommercialDraft/Line/Acceptance в прежней SQLite. Строка покрывает полный frozen OrderItem, сервер выводит quantity/unit, UNIQUE исключает повтор service+item. WorkLot leaves не управляют ценой;5+25 остается30парами. Все исходные позиции требуют полноценного покрытия.
- Минимальный каталог имеет service/price/tax append-only revisions с CAS/current UNIQUE. Источники pinned, stale требует explicit refresh/new review, Accepted независим от текущего каталога. Missing не0, incomplete можно сохранить. Management manual/free с reason/actor; Reception защищенно читает без edit/remove/refresh такой строки, может добавлять другие каталожные строки и принять актуальные полные условия.
- Первый Accepted — отдельная явная запись сотрудником method/party/basis/confirmed с serveractor/time, не customer signature/legal proof/payment/invoice/processing. Короткий BEGIN IMMEDIATE проверяет fresh guard/permissions/versions/digest/sources/coverage/math и атомарно пишет snapshot/order/event/receipt. Intake/RS/AS/dates/holds неизменны; unlock/второй Accepted/corrections отсутствуют.
- Альтернатива: полный прайс/AgreementVersion/скидки/финансовый ledger или pricing по WorkLot; отклонена как вне этапа и источник удвоения scope. [Контракт](../02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md).

### ADR-043 — Версионируемая точная арифметика и минимальные доказательства

- Решение: EUR integer cents в JS safe range, BigInt intermediates, string parser comma/dot без thousands/exponents/fractionalcents. `line-half-up-v1`:NET tax от полной linebase, GROSS tax выделяется из полной grossbase, half-up на строке; totals/taxgroups суммируют готовые строки.30×19,99GROSS TEST19%=599,70gross/95,75tax/503,95net;NET=599,70net/113,94tax/713,64gross. UI форматирует целую/дробную части без cents÷100 float.
- Basis всегда явная, смена очищает raw amount и требует подтверждения. Tax config explicit VAT ratebps либо unsupported; missing не0 и не предустановленный налоговый режим. Это ENGINEERING DEFAULT / OWNER REVIEW, не вывод о применимости налогов/кассы.
- Immutable snapshot минимален: frozen customer4fields/items9fields, service namesDE/RU/versions, scope/sources/cents/basis/rate/results/policy и employee agreement. Не копируются вся карточка организации или browser subtotal. Причина integer arithmetic: [SQLite floating point](https://www.sqlite.org/floatingpoint.html).
- Actor-scoped365d receipt/fingerprint/required_permission сохраняет свежую авторизацию replay после изменения/удаления источника. Expiredknownkey не новый; differentaccept commands возвращают единственную acceptance. Старый register replay — historical receipt без downgrade/counter/hold effects.

### ADR-044 — Schema4 с сохранением данных и единый privacy/recovery контракт

- Решение: frozen migrations1–3 не изменены;4добавляет9таблиц, всего35. Для CHECK orders контролируемый recommended SQLite rebuild: FK OFF до owned BEGINIMMEDIATE, orders_next/copy/dropold/renamenew/recreate dependencies/FKcheck/COMMIT/FKONfinally; не writable_schema/постоянный FKOFF. [SQLite schema changes](https://www.sqlite.org/lang_altertable.html#otheralter), [transactions](https://www.sqlite.org/lang_transaction.html).
- Main3→4 только после фактического baseline, online backup с WAL/isolated restore и повторного backup CLI.26прежних таблиц/identity/bootstrap/ledger1–3 сохранены по count+digest; integrityok/FK0, повторexisting,9новых tables пусты. Owner/пароль/роли не пересоздаются. [Online Backup API](https://www.sqlite.org/backup.html). Same-Mac copy не independent recovery.
- Прежние strict16KiB POST/HostOrigin/CSRF/no-store/SQLparams/permissions на каждом действии сохранены,18pricing operations без public route. [OWASP authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
- Обычная навигация/Back/DE/RU сохраняет canonical unknown request в RAM. Непрозрачный отказ чтения бизнес-данных или проверки access session скрывает private DOM до validated same-context session; непрозрачный отказ записи/некорректная квитанция оставляет unknown с видимым exact retry и неизменным commandId/body, без немедленной общей блокировки. Подтвержденный storage/schema/permission failure и security reset очищают все business providers/Chrome, не оставляя соседнего PII. Offline logout держит только volatile revocation intent; matchingpeer получает contextId без CSRF/PII и завершает исходный revoke, другой actor не затрагивается. Новый login старые commands не возвращает.
- Onest/nativecontrols/MotionFoundation сохраняются, rollingnumbers/textfade/animationcommitwait нет. Технические проверки/a11y/скриншоты и ручная owner visual acceptance различаются. Следующие production/finance/files/desktop этапы не начинаются автоматически.

05.11.2026, закрытие Stage06: verify-02 exit0,289unit/native/21files,230browser/115each,0skipped/flaky/unexpected. Typecheck/lint/workspace/build/main lifecycle/cookies/actual restart Draft+Accepted+RSAS/missing+corrupt PASS.193source SHA a751de9cb6cd194b2d7248f37472ebab747762fc40e36290e84feeb3139e41da до/после совпал. Main35tables/owner1/bootstrap1, все26предыдущих таблиц/credentials/metadata/ledger1–3 сохранены,9новыхпусты; повторно сверено после preview. Frozen1–4 неизменны. One owned preview4317 verified hydrated login bothbrowsers; password/bootstrap не использовались. [Финальный отчет](../../05-Test-Reports/STAGE_06_SERVICES_PRICING_REPORT.md). Локальный commit без push/публикации, после handoff остановка. READY не означает owner approval, tax certification/security audit или production-data admission.

## Отдельная правка перед Stage07 · READY FOR OWNER REVIEW

05.11.2026. Основание: поручение владельца подключить канонический логотип и устранить обрезку sidebar при увеличении текста. Это не начало Stage07 и не пересмотр бизнес-правил Stage06. [Отдельный отчет](../../05-Test-Reports/BRAND_IDENTITY_REPORT.md).

### ADR-045 — Оригинальный RS, общий BrandIdentity и адаптация без уменьшения текста

- Решение: один локальный `public/brand/reschuhe-rs.svg` и shared BrandIdentity во входе/sidebar/компактной шапке. Канонический SVG сохранен без изменений8190байт, SHA-256 `d7da3f0cc4b268c049a3695e1c3e759bbf2d46a9a8f482d0d92537ccf248d3a5`. Цвет/пропорции/metadata оригинала сохранены; подпись приложения доступна текстом. Внешних запросов к источнику при работе нет.
- Sidebar column `min(15rem,320px)` растет с текстом до предела; затем полные подписи/controls переносятся. Onest и пользовательский масштаб не уменьшаются. Реальный fullverify01 выявил4text200fail вorder/pricing, по2вкаждом engine; quantity grid стал адаптивным с базой10rem, dt/eyebrow wrapping ограничен соответствующими областями. Native controls/navigation guards и reduced motion не переписаны.
- Это bounded presentation change: server business/access modules, permissions, frozen migrations1–4, SQL и зависимости не меняются. Main schema4/35таблиц/owner/credentials/roles сохранены поreadonly baseline и финальной сверке после preview. Seed/миграции/bootstrap/password reset не выполняются. Старые Stage06reports/evidence сохраняются.
- Статус: final brand-verify-02 exit0,289unit/native+246browser (123each),0skipped/flaky/unexpected; typecheck/lint/workspace/build/lifecycle/cookies/actual restart PASS. Source196до/после совпал. Один preview4317 verified hydrated login обоими engines без пароля/bootstrap; локальная фиксация безpush. READY не означает owner approval. [Окончательные факты](../../05-Test-Reports/BRAND_IDENTITY_REPORT.md); Stage07 не начат.

## 12 ноября 2026 · Уточнение владельца и основа следующей разработки

### ADR-046 — Внутренний учёт, счета из карточки и самостоятельная касса

Студия рассчитывает в Studio OS согласованную сумму. Для операции в отдельной кассе оператор вручную переносит сумму и при необходимости постоянный номер клиента. Постоянные номера K/ORG и паспорта AS из действующей системы служат основой истории клиентов и обуви. Первыми развиваются рабочие задания, интервалы смен и операций, расходники, фотодосье до/после и отчёты руководителя.

Выставление Rechnung и отправка её из карточки в персональном фирменном HTML-письме входят в план Studio OS. Выпуск оригинала, отправка и подтверждение оплаты учитываются отдельными событиями. Платёжные карты, кассовые интеграции, фискальная печать и собственная кассовая функция с TSE отнесены за пределы текущих поставок. Техническая готовность отдельного устройства к печати для этих решений не предполагается.

Предложенную очерёдность и критерии приёмки фиксируют [план разработки](STUDIO_OS_DEVELOPMENT_ROADMAP_RU.md) и [план функционала](STUDIO_OS_FUNCTIONAL_PLAN_RU.md). Параметры конкретного налогового профиля, почтового отправителя и стоимости труда остаются открыты до соответствующей поставки.

### ADR-047 — Очередь без второй регистрации и без миграции в 07.1 · 12 ноября 2026

Начальная очередь читается из существующих WorkLot и принятого снимка. Факт согласования и состояние работы — разные сведения. Экран рабочего места и сводка для приёмки используют одну проверку состава. Описание операции читается из редакции, закреплённой при согласовании. Работник получает только операционные поля и не приобретает доступа к каталогу цен или клиентской карточке.

Новая версия схемы понадобится с первой сохраняемой командой 07.2; чтение не создаёт назначение. [Контракт и следующий шаг](../02-Business-Workflows/PROCESSING_QUEUE_07_1_RU.md).

### ADR-048 — Ответственность и части без изменения приёма · 12 ноября 2026

Миграция 5 добавляет неизменяемый журнал: событие назначения, передачи или разделения и квитанция повтора — одна строка. На каждую конечную часть действует своя версия. Текущий ответственный вычисляется по последнему принятому событию. Разделение создаёт две постоянные составные идентичности и обе величины в одной записи; исходная WorkLot остаётся корнем приёма. В сумму включаются только конечные части. Новые строки услуг и начисления не создаются. [Реализация](../02-Business-Workflows/PROCESSING_QUALITY_IMPLEMENTATION.md).

### ADR-049 — Рабочее время согласованной услуги · 12 ноября 2026

Схема 6 связывает события старта, паузы, возобновления и завершения с конкретной принятой строкой, частью и версией назначения. Закрытый интервал принадлежит сотруднику, который его открыл. Руководитель может поставить работу другого сотрудника на паузу с объяснением. В истории сохраняются оба имени. Для ручного труда принят один открытый интервал на мастера и на часть. Часы разных мастеров могут идти одновременно. [Контракт и визуальные этапы](../02-Business-Workflows/PROCESSING_QUALITY_IMPLEMENTATION.md).

### ADR-050 — Atelier становится общей визуальной основой Studio OS

По уточнению владельца перенос выполнен во время 07.3. Следующие рабочие экраны развиваются непосредственно в приложении. Слепок использует существующую выборку очереди и её права. Вклад мастера использует сохранённые интервалы по услуге. Недельный экран руководителя уже доступен в DEMO. Для рабочего расчёта необходимы фактические затраты на труд, материалы и контроль качества. [Рабочие экраны и приёмка](../../05-Test-Reports/stage-07-atelier-transfer/README.md).

### ADR-051 — Проверка относится к точному набору результатов

В 07.4 готовность вычисляется по всем текущим частям заказа. Руководитель проверяет версию назначения и результаты конкретных попыток услуг; принятие и возврат — новые факты. Один возврат разрешает повторить только отмеченные услуги этой части. Время повторной работы и согласованная стоимость учитываются независимо. [Контракт](../02-Business-Workflows/PROCESSING_QUALITY_IMPLEMENTATION.md) · [проверки](../../05-Test-Reports/stage-07-quality/README.md).

### ADR-052 — Контекст очереди и смена прав в Atelier

Поиск, фильтры, выбранная часть и представление сохраняются в памяти сеанса во время обычной навигации. Сервер заново проверяет доступ к каждой выборке и команде. Руководитель получает признак необходимости переназначения по тому же правилу, по которому сервер выбирает доступных исполнителей. Переназначение остаётся явным действием и сохраняется в журнале. [Приёмка 07.5](../../05-Test-Reports/STAGE_07_PROCESSING_REPORT.md).

### ADR-053 — Номер вещи, бирка визита и физическая выдача

Постоянный паспорт AS объединяет визиты индивидуальной вещи. Каждая часть текущего визита получает собственную бирку T. При разделении две новые бирки наследуют последнее место P, а скан общей бирки показывает обе замены. Скан открывает карточку. Подтверждение сотрудником записывает одну выдачу H с получателем и количеством. Продажу, оплату и согласованную стоимость ведут отдельные журналы. Проверка прав и готовности, запись выдачи и освобождение конкретной вещи для следующего визита выполняются в одной транзакции. [Серии и действия сотрудников](../02-Business-Workflows/PICKUP_AND_NUMBERING_RU.md) · [приёмка](../../05-Test-Reports/stage-08-pickup/README.md).

### ADR-054 — Обращение после выдачи и следующий физический визит

Старая бирка навсегда указывает на свою исходную позицию и фактическую выдачу. Претензия RK создаётся по этой выдаче с причиной и количеством. Решение руководителя хранится отдельно от первоначальной записи. При физическом приёме индивидуальной вещи сотрудник подтверждает совпадение с постоянным AS. Создание обычного зарегистрированного заказа, новой бирки, удержания вещи и ссылки на исходную H выполняется в одной транзакции. Визит можно связать с открытой претензией. Права и текущее состояние проверяются на сервере, повтор команды возвращает исходный результат. [Рабочий процесс](../02-Business-Workflows/AFTERCARE_VISITS_AND_CLAIMS_RU.md) · [проверки](../../05-Test-Reports/stage-09-aftercare/README.md).

### ADR-055 — Рабочий день сотрудника отдельно от часов услуги

Схема 10 добавляет один неизменяемый журнал событий смен. Источник времени — сервер. Отметки одного сотрудника получают последовательную версию и ключ повтора; проверка прав, перехода и состояния услуги и запись выполняются в одной транзакции. Смены разных сотрудников могут пересекаться. На перерыв или завершение смены требуется закрытый интервал ручной работы; для нового интервала услуги требуется рабочая смена. Для старых интервалов доступно завершение без придуманной истории присутствия. День журнала определяется по Europe/Berlin, длительность — разностью фактических моментов. Свою смену отмечает сам сотрудник; сводку открытых смен получает только Management. Следующим инкрементом предусмотрены запрос и утверждение поправок. [Рабочий процесс](../02-Business-Workflows/SHIFT_ATTENDANCE_RU.md) · [проверки](../../05-Test-Reports/stage-10-1-shifts/README.md).

### ADR-056 — Поправка окончания смены и проверяемая история

Схема 11 сохраняет запрос и решение в отдельных неизменяемых журналах. Исходные отметки сохраняются. Утверждение пропущенного ухода добавляет одно окончание смены в той же транзакции. Поправка уже зарегистрированного ухода задаёт действующее время для расчёта. Версии смены, последней утверждённой поправки, соседний выход и интервалы труда проверяются повторно при решении. Берлинское местное время с точностью до минуты переводится в однозначный момент, для двух осенних вариантов выбирается смещение. Руководитель, который решает собственный запрос или уточняет свою смену, указывает обоснование и подтверждает самопроверку. Для отключённого аккаунта руководитель может инициировать запрос от своего имени. Записи всегда различают сотрудника, автора обращения и автора решения. [Функция и границы этапа](../02-Business-Workflows/SHIFT_CORRECTIONS_RU.md) · [проверки](../../05-Test-Reports/stage-10-2-corrections/README.md).

### ADR-057 — Утверждённая хронология прихода и перерывов

Схема 12 хранит запрос, исходные и предложенные отметки, отдельное решение руководителя. Действующая последовательность складывается из последней утверждённой поправки и последующих физических отметок. Дневной журнал, сводка команды, часы услуг и поправки ухода используют эту же последовательность. В одной транзакции проверяются фактические интервалы работавшего мастера, границы соседних смен, состояние запроса и полномочия. Контакт на границе интервалов допустим. Две разновидности запросов используют общую очередь, историю и серию идентификаторов. [Процесс и исходные данные проверки](../02-Business-Workflows/SHIFT_ARRIVAL_AND_BREAKS_RU.md).

### ADR-058 — Стеклянная подошва в рабочих экранах Atelier

Одна модель в 30 сечений рисуется по профилю из принятого макета, с локальным материалом, светом, фасками и слоем тени. Команды партии задают состояние сечений. Выбор угла доступен с клавиатуры, нажатие паузы останавливает движение, системное сокращение анимации даёт неподвижное представление. Существующие две проекции работают при недоступном графическом контексте. [Снимки и проверка движения](../../05-Test-Reports/stage-10-3-atelier/README.md).

### ADR-059 — Табель сотрудника и неизменяемые редакции PDF

13 ноября 2026. Календарная неделя и месяц считаются по тем же интервалам, что и журнал смен Europe/Berlin. Ожидающая поправка, незавершённая смена и незавершённый календарный период исключают финальное утверждение. Management проверяет и подтверждает итог выбранного сотрудника. Перед записью сервер ещё раз сверяет его права, исходные данные и номер предыдущей редакции. Для уже утверждённых часов повторное подтверждение возвращает ту же редакцию.

Для компактного внутреннего табеля снимок, автор, дата выпуска и готовые DE/RU PDF фиксируются вместе в закрытой SQLite. Это позволяет восстановить точные выданные файлы из штатной резервной копии. Решение относится к табелям. Крупные фотоматериалы и клиентские документы развиваются по отдельному плану защищённого файлового хранилища. У недели и месяца самостоятельные утверждения. Последующие исправления требуют нового утверждения затронутого периода. [Контракт](../02-Business-Workflows/TIMESHEETS_RU.md) · [Приёмка](../../05-Test-Reports/stage-10-4-timesheets/README.md).

### ADR-060 — Закрытое фотодосье индивидуального визита AS

13 ноября 2026. Постоянный AS связывает историю изделия. Для фото единицей привязки служит индивидуальная партия зарегистрированного визита. Схема 14 проверяет тройку партия, RS и AS. Решение сохраняет отдельные исходное состояние, фотографии и версии каждого посещения. Приёмка и Management читают всю историю по своим полномочиям. Мастер работает с изображениями конкретного назначенного визита. Сервер повторно проверяет доступ перед сохранением.

Точные оригиналы и очищенные JPEG для просмотра находятся в закрытом файловом хранилище. Этап, ракурс, хеши, размеры, автор и цепочка замен находятся в SQLite. Резервная копия использует перечень файлов из уже сохранённого снимка базы. Проверочное восстановление сверяет байты каждой редакции. [Рабочий процесс](../02-Business-Workflows/AS_VISIT_PASSPORT_RU.md) · [Приёмка в Chromium и WebKit](../../05-Test-Reports/stage-11-passport/README.md).

### ADR-061 — Загрузка HEIC на локальном Mac студии

14 ноября 2026. В тех же правах и карточке визита доступны два источника снимка. Для файла с телефона используется стандартный выбор изображений с поддержкой HEIC. Для устройства, подключённого к Mac студии по USB, приёмщик или назначенный мастер выбирает один файл в нативном окне ImageCaptureCore. Окно читает выбранный HEIC в память. Данные координат, авторов и весь список файлов телефона в браузер не передаются. Доступ проверяется до появления окна и ещё раз перед записью. Закрытие формы отменяет ожидающий выбор. Сервер Atelier слушает локальный адрес Mac.

Схема 15 расширяет перечень допустимых форматов оригинала в существующей таблице и сохраняет прежние строки, ключи и неизменяемость редакций. Оригинал хранится в точности в полученном виде. Ограниченный по времени отдельный процесс Apple Image I/O возвращает приложению повёрнутые пиксели sRGB. Из них создаются JPEG до 2400 пикселей и миниатюра до 480. Для сборки на Mac нужны Apple Command Line Tools. Клиентам и сотрудникам во время загрузки конвертер или компилятор не требуется. [Процесс](../02-Business-Workflows/AS_VISIT_PASSPORT_RU.md) · [Проверка](../../05-Test-Reports/stage-11-1-heic/README.md).

### ADR-062 — Рабочие роли на общем Mac

22 ноября 2026. Именной сеанс определяет, кто выполняет действие за общим Mac. При выходе сотрудника его смена и начатая услуга продолжаются до явной команды в соответствующем журнале.

Руководитель может менять рабочие роли и активность учётных записей приёмки и обработки. Сервер внутри транзакции проверяет текущие и запрошенные роли, версию записи и давность подтверждения личности. Имена, язык, создание аккаунтов и управление руководителями и администраторами доступны через соответствующие административные процедуры. Изменение доступа отзывает действующие сеансы сотрудника, а журнал фиксирует автора и получателя изменения.

Локальный сервер уведомляет открытые вкладки сотрудника после сохранения. В уведомлении нет данных клиента или полномочий. Браузер заново проверяет сеанс, убирает закрытые карточки и освобождает адреса изображений. Срок сеанса, проверка при возврате в окно и серверный контроль чтения файла действуют независимо. [Сценарий и результаты S01](../../05-Test-Reports/s01-shared-mac/README.md).

### ADR-063 — Полка при регистрации и согласованный экспресс

При основной регистрации приёмщик фиксирует состояние и выбирает реальное место для каждой позиции. Сервер проверяет полномочия и сохраняет первичное размещение в той же транзакции, что RS, AS и бирку. При разделении текущая полка наследуется каждой частью. Повторное размещение использует версию журнала. Исходная бирка указывает на обе действующие части. Быстрый повторный визит из истории выдачи пока сохраняет прежний порядок размещения.

Доплата за экспресс привязана к строке конкретной позиции в согласованном расчёте и требует обещанного срока и основной услуги. Руководитель видит полную цену заказа и входящую в неё доплату позиции. Мастер получает приоритет, срок и физические работы. Существующие согласования читаются с обычным приоритетом. [Протокол S02](../../05-Test-Reports/s02-intake/README.md).

### ADR-064 — Осмотр и полка повторного визита

Старая бирка открывает исходную выдачу. Когда пара снова поступает в студию, сотрудник подтверждает её постоянный AS, описывает состояние и выбирает действующую полку. Новый заказ, бирка и размещение фиксируются вместе. Повтор той же команды возвращает оформленный визит.

Зона и сторона относятся к позиции конкретного визита. Приёмщик указывает сторону после выбора зоны. Старые осмотры сохраняют прежнее описание, ранее не записанные поля остаются пустыми. [Проверка двух визитов](../../05-Test-Reports/s02-return-inspection/README.md).

### ADR-065 — Список повреждений при осмотре

Каждое повреждение принадлежит позиции конкретного визита. Тип, зона и сторона записываются вместе. Приёмщик может добавить, исправить и убрать отметки в черновике. После регистрации список закрепляется за заказом и биркой. Следующий визит использует тот же AS и начинается со своего пустого списка.

Схема 17 добавляет таблицу повреждений. Старые зоны, стороны и текст сохраняются в прежнем виде. Система не выводит тип повреждения из свободного описания. [Проверка двух визитов](../../05-Test-Reports/s02-visit-defects/README.md).

### ADR-066 — Обещание срока по свободному времени мастеров

Руководитель публикует датированные интервалы конкретных мастеров, доступные для экспресса после обычных заказов и перерывов. Норматив услуги задаётся отдельно на пару и на изделие. Приёмщик получает итог по позиции без персонального расписания. Расчёт использует время Берлина и учитывает доступные будущие минуты. Сумма длительностей физических услуг на одну единицу должна поместиться в непрерывный интервал одного сотрудника. Несколько единиц распределяются по доступным интервалам. Строка доплаты времени не занимает.

Первоначальная дата приёмки сохраняется. Выбранный при согласовании срок и резервы фиксируются при подтверждении в одной транзакции с ценой. Если время заняли в другой приёмке, повторная проверка отклоняет устаревшую дату. Очередь мастеров сортирует и фильтрует по фактически согласованному сроку. Предыдущие согласования читаются со своей исходной датой. [Два сценария и проверка одновременного согласования](../../05-Test-Reports/s02-express-capacity/README.md).

### ADR-067 — Остановка пары при риске для материала

Назначенный мастер останавливает активную услугу с обязательной причиной. Закрытие рабочего интервала и создание запроса старшему фиксируются вместе. Пока требуется решение, блокируются все услуги и передача этой пары. Другие пары сохраняют свои назначения и состояние.

За решение отвечает сотрудник с производственной ролью руководителя и правом `processing:review-stop`. Автор остановки не утверждает её сам. Старший записывает инструкцию или вопрос для согласования с клиентом. Во втором случае разрешение требует отдельной записи о полученном согласии. После разрешения мастер сам запускает таймер. Каждая запись связана с конкретной остановкой, автором и временем. Согласованная цена, состав заказа и срок меняются только в соответствующих рабочих процессах. [Протокол F49](../../05-Test-Reports/s02-work-review/README.md).

### ADR-068 — Выбор конкретного USB-источника при импорте HEIC

Источник выбирается явно в окне macOS, открытом из формы конкретного визита. Одинаковые имена различаются по временному номеру подключения и USB-порту, когда порт доступен. Выбор привязан к объекту подключённой камеры. Идентификаторы и список файлов телефона остаются в процессе выбора на Mac.

Смена источника очищает выбранный файл и миниатюру. Открытие и закрытие сессий выполняются по очереди. Отключение выбранной камеры прерывает импорт. Для сохранения сервер заново проверяет доступ сотрудника к визиту. [Протокол двух визитов](../../05-Test-Reports/s03-usb-sources/README.md).

### ADR-069 — Прямая съёмка в визит по Continuity Camera

После проверки прав Mac открывает окно с AS, RS и этапом из карточки. Сотрудник выбирает системную команду для своего iPhone, делает снимок на самом телефоне и подтверждает передачу. Приёмник читает изображение из буфера конкретной службы. До записи сервер повторно проверяет доступ к визиту. Закрытие формы прерывает ожидание. Повтор подтверждённой команды возвращает сохранённый кадр.

Служба Apple управляет выбором камеры и экраном iPhone. Для реестра устройств сотрудников, индивидуального отзыва и показа AS на экране телефона потребуется отдельная реализация. [Протокол](../../05-Test-Reports/s03-direct-capture/README.md).

### ADR-070 — Восстановление доступа сотрудников и владельца

Владелец подтвердил отдельное право администратора macOS на этом Mac. Студия проверяет его локально перед заменой пароля владельца. Действие со страницы гостя ограничено показом инструкции и выделением утилиты в Finder. Для сотрудников используется подтверждённая административная сессия студии, временный пароль, обязательная смена и немедленный отзыв старых сеансов. [Контракт доступа](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md) · [Проверки](../../05-Test-Reports/staff-password-recovery/README.md).

### ADR-071 — Карточка визита перед съёмкой на iPhone

Владелец выбрал отдельную карточку перед съёмкой. Mac кодирует в QR локализованный текст с AS, RS и этапом, полученными из открытого визита. Команда iPhone читает код и показывает результат. Переход к съёмке подтверждает сотрудник в окне Mac. Студия продолжает работать по локальному адресу. В карточку не включаются ссылка, учётные данные или фотографии. Системную команду съёмки запускают для телефона, на котором сотрудник прочитал карточку. [Проверка](../../05-Test-Reports/s03-visit-card/README.md).

### Физические номера полок у стойки приёмки · 23 ноября 2026

Фиксированные диапазоны A-01…A-15 и B-01…B-16 доступны до первого заказа. Право размещения позволяет использовать эти полки. Именованные места по-прежнему добавляет руководитель. Все размещения ссылаются на постоянную строку справочника, созданную в той же транзакции, что и первое размещение. [Правила](../02-Business-Workflows/PICKUP_AND_NUMBERING_RU.md).

### S03 · Идентификация камеры в сети студии

Владелец выбрал Wi-Fi студии после подключения сети. Служебная OS продолжает слушать только адрес Mac. Для будущей камеры подготовлены отдельная проверка клиентского сертификата и реестр версии 20 с историей отзыва. Системное меню съёмки Apple проверяет доступ сотрудника к визиту. [Протокол](../../05-Test-Reports/s03-camera-devices/README.md).

### S03 / F41 · Решения по фотографиям одного визита

В запрос включаются версии фото, уже сохранённые в том же визите. Решение руководителя требует основания. Открытая претензия этого визита препятствует одобрению удаления. Для приёмки восстановленной базы используется отдельная сверка журнала с последним доверенным экземпляром. Правила исполнения и сроки хранения ожидают решения студии. [Рабочий порядок](../02-Business-Workflows/VISIT_PHOTO_REQUESTS_RU.md).

### F41 · Временные интервалы проверки

До юридической проверки применяются рабочие ориентиры для ручного рассмотрения. Руководитель проверяет фото через 90 дней после выдачи в этом визите, карточку заказа через 12 месяцев после закрытия, организационную переписку через 90 дней после решения вопроса, комплект копий каждые 30 дней. По обращению клиента рассмотрение начинается сразу. [Подробности](../02-Business-Workflows/VISIT_PHOTO_REQUESTS_RU.md).

### S03 / F51 · Автономная подпись в учебном контуре

До подключения сети студии планшет получает один автономный документ. Приёмщик принимает результат в исходную карточку. Редакция и оба решения сохраняются вместе с рукописной подписью. Отзыв добровольного согласия — отдельная запись. [Порядок работы](../02-Business-Workflows/CUSTOMER_TABLET_SIGNING_RU.md).

### F51 и начало S04 · Передача на подпись и разбор рабочего дня

Для беспроводной подписи используется передача файлов на выбранное устройство через AirDrop. Карточка подтверждает только проверенный возврат. Общие дела и оборудование получают раздельный учёт. На первом шаге S04 рабочее время без привязки к заказу выводится как остаток по журналу сотрудника. [Правила и следующий шаг](../02-Business-Workflows/S04_WORKDAY_RU.md).

### S04 / F23 · Общие дела смены

В схеме 23 каждая смена категории записывается с сотрудником и серверным временем. Заказ и общее дело одного сотрудника не пересекаются. Перерыв и выход закрывают общее дело в момент отметки. Утверждённый выход закрывает его в момент согласованного ухода. [Рабочий процесс](../02-Business-Workflows/S04_WORKDAY_RU.md).

### S04 / F16 · Сушка партии

Схема 24 хранит места сушки и интервалы занятости. Одно место занимает одна партия до явного снятия. Учёт сушки отделён от ручной работы, смен и полок выдачи. Реальные места руководитель настроит позже. [Рабочий процесс](../02-Business-Workflows/S04_WORKDAY_RU.md).

### S05 / F25 · Учёт по упаковкам и миллилитрам

Схема 25 хранит карточку с объёмом упаковки и журнал движений. Цена в центах фиксируется при каждом приходе. Расход в сотых долях мл привязан к назначению мастера, принятой партии и фактическому количеству пар. Повтор команды защищён её идентификатором, одновременное списание — версией остатка и транзакцией. Шаблоны восьми средств сами по себе движения не создают. [Рабочий процесс](../02-Business-Workflows/S05_MATERIALS_RU.md).

### S05 · Отдельный склад и оборудование

Каталог из восьми реальных двуязычных карточек открыт сотрудникам до первой поставки. Руководитель ведёт описания, тару, приход и цены. Мастер списывает расход и управляет сушкой из своей партии. Владелец подтвердил вместимость Bieffe Dry Box в 12 пар. [Проверка](../../05-Test-Reports/s05-catalog/README.md).

### S05 / F26 · Расход на работу и доработку

Новое списание связано со строкой принятого заказа и текущей версией контроля качества. Возврат допускает расход только на указанные в решении услуги. Старые движения сохраняют первоначальную привязку к партии. [Проверка](../../05-Test-Reports/s05-material-use/README.md).

### S05 / F27 · Фактический пересчёт склада

Руководитель вводит фактический остаток и объясняет расхождение. Пересчёт, поставки и расход на услуги используют одну последовательность движений. При изменении остатка требуется повторная сверка. [Проверка](../../05-Test-Reports/s05-stock-count/README.md).

### S05 / F50 · Инвентарь и простой оборудования

Поломка исключает шкаф из выбора. Место освобождается при физическом снятии партии, исправность восстанавливает руководитель после записи о ремонте. История хранит причину, ответственного и длительность простоя. [Проверка](../../05-Test-Reports/s05-equipment/README.md).

### S05 · Общая сверка склада и ремонта

В приёмке сверяются четыре движения одного материала, повторная проверка качества и простой шкафа на одной партии. Копия должна воспроизводить фактический остаток, историю движений и запись ремонта. На дату приёмки оставлена поддерживаемая ветка Node.js 24, совместимые инструменты разработки обновлены. [Результаты](../../05-Test-Reports/s05-acceptance/README.md).

### S06 / F28 · Стоимость труда и материала на дату работы

Ставка закрепляется при старте каждого рабочего интервала. Расход получает стоимость из доступных на момент списания поставок по FIFO. Последняя физическая выдача фиксирует прямую себестоимость заказа в той же транзакции. Старые записи без ставки или цены остаются видимо неполными. Права на финансовые суммы и назначение ставок принадлежат руководителю. Распределение общих затрат остаётся открытым решением S06. [Правила](../02-Business-Workflows/S06_DIRECT_COST_RU.md).

### S06 / F28 · Распределение накладных расходов

Для внутреннего управленческого расчёта применяется единый бюджет общих расходов за типичный месяц и план продуктивных часов всех мастеров за тот же период. Утверждение руководителя действует на следующие старты и возобновления. Труд и материалы уже учтены в прямых затратах. Накладные распределяются на фактическое активное время основной услуги и доработки с единым округлением суммы каждой версии правила в пределах заказа. Сохраняются исходные бюджет и часы, прямые, накладные и полные суммы. Старые прямые расчёты продолжают открываться в прежнем виде с отметкой о недостающей истории. [Процесс и пример](../02-Business-Workflows/S06_DIRECT_COST_RU.md).

## 26 ноября 2026 · Справочник приёмки и источник указаний по химии

Постоянные признаки индивидуального изделия выбираются при создании паспорта, а состояние и дефекты приёмщик отмечает на каждом визите. У нового изделия есть пустой набор признаков, ручной вариант сохраняет авторское описание. Выбор сохраняется в существующих полях заказа и его зарегистрированном снимке. Чтение прежних заказов и ручные исправления черновика поддерживаются.

Мастер читает один и тот же блок подготовки в карточке конкретного средства и в задании при выборе материала. Основание — исходная карточка соответствующего буквенного кода. Для A и I в ней заявлена готовность, для D и H указан способ применения из оригинального баллона, для B, C, J и K пропорция отсутствует. Для последующих концентратов нужен точный артикул и источник с определением пропорции.

Рабочие накладные расходы, продуктивные часы и ставки пока оставлены открытыми по решению владельца. Руководитель видит заполненность в разделе «Финансы». Схема рабочей базы сохраняет версию 31. [Инструкция](../02-Business-Workflows/GUIDED_INTAKE_AND_CARE_RU.md).

## 27 ноября 2026 · Документ при приёмке и подтверждение из кассы или банка

Приёмщик и руководитель выпускают документ из согласованного заказа. Факт получения денег требует явного подтверждения, суммы и источника. Для сверки сохраняются сотрудник, время и указанная внешняя ссылка. После первого счёта дальнейшая оплата создаёт подтверждение со ссылкой на этот счёт. Номер, плательщик, реквизиты студии, язык, услуги, НДС, оплата, остаток и готовые байты PDF сохраняются одной транзакцией в схеме 32. Номер счёта формируется из уникальной части номера заказа с префиксом RE, подтверждения — с префиксом AB и номером редакции. Одновременные действия сверяют текущую редакцию заказа по журналу документов. При повторе команды сервер проверяет сотрудника и её содержимое.

Реквизиты выставителя задаёт руководитель в настройках. Владелец решил заполнить рабочий профиль лично. Для документов доступны немецкий и русский языки. Приём средств остаётся во внешней системе. [Проверка, границы и файлы](../../05-Test-Reports/s07-reception-documents/README.md).

### S07 / F29 · Выданный счёт и история исправлений

Счёт хранит выданные байты PDF. Поправка добавляет отдельный документ с собственным номером, ссылкой на исходный счёт и предыдущую поправку, основанием и сотрудником. Для скачивания доступны оригинал и каждая редакция. PDF исправления содержит исходный файл как вложение. Версия базы 33 вводит историю исправлений и сохраняет ранее выданные документы.

Руководитель оформляет правку в общем архиве. Приёмщик читает историю по своему заказу. Изменение цены использует исходную ставку НДС позиции и обновляет сумму выставленного счёта. Согласование услуг и подтверждённые внешние оплаты сохраняются. Положительная разница между внесённой оплатой и новым итогом показывается как переплата. Повтор одной команды безопасен, а для параллельной правки требуется актуальная версия документа и оплаты. [Сценарии приёмки](../../05-Test-Reports/s07-invoice-archive/README.md).

### S07 / F32 · Экземпляр карты заказа для клиента

28.11.2026. Основанием для выпуска служит зафиксированное согласование конкретного заказа. Карта получает собственный номер внутри RS и язык. Согласованные суммы и названия услуг сохраняются на уровне позиции, состояние и повреждения берутся из осмотра этого визита. Поля для служебных наблюдений, расчётов, платежей и подписей исключены из клиентского шаблона.

Приёмщик указывает, какие кадры передаются этому клиенту. Исходное состояние выбора пустое. Выпуск и каждое открытие проходят проверку полномочий, принадлежности фото визиту и действующих ограничений. Выбранная рабочая JPEG-копия уже очищена от метаданных. Архив фиксирует оформление, ссылки на кадры и контрольную сумму PDF. При открытии по ним собираются точные байты выпущенного файла. Новая версия получает следующий номер. [Проверка выпуска, ограничений и восстановления](../../05-Test-Reports/s07-customer-order-card/README.md).

### S07 / F33 · Дата документа и разница по исправлению

28.11.2026. Бухгалтерский реестр читает неизменяемые финансовые документы по дате выпуска в Europe/Berlin. Исходный счёт даёт полную сумму, каждое исправление — разницу относительно предыдущей версии. Итог по внешним оплатам рассчитывается отдельно по сумме конкретного подтверждения, включая аванс в исходном счёте. Документ нового периода учитывает исходную версию за любой предыдущий период. Это сохраняет суммы уже выгруженных месяцев.

Выгрузка доступна руководителю. Один CSV содержит строки документов, отдельный CSV в ZIP содержит итоги. В архив попадают точные выданные PDF выбранного периода. Перед скачиванием сервер повторно проверяет полномочия и состав просмотренного реестра. Учётные проводки, формат импорта в программу бухгалтера и электронные счета требуют отдельного решения. [Проверка и файлы](../../05-Test-Reports/s07-accounting-register/README.md).

### S08 / F30 · Отправитель студии и история передачи PDF

Приёмщик и руководитель явно выбирают выпущенную версию документа, адресата текущего заказа и язык письма. Исправление счёта и исходный счёт остаются отдельными вложениями на выбор. Для карты заказа проверяется доступ к фотографиям в момент каждой отправки. Рабочий ящик настраивает руководитель на Mac. Параметры SMTP проверяются через TLS. Секрет привязан к набору данных в связке ключей macOS.

Схема 35 сохраняет намерение отправить письмо до обращения к почте, адрес, сотрудника, текст, контрольную сумму PDF и результат. Повтор одной команды сохраняет одну попытку. Одновременные подтверждения проверяются в транзакции. Ответ почтового сервера фиксируется независимо от того, остался ли сотрудник в системе. Неопределённый исход требует сверки руководителем перед повтором. История восстанавливается вместе с заказом. [Проверка на двух браузерах](../../05-Test-Reports/s08-document-mail/README.md)

### S08 / F31 · Одно приглашение за фактическим остатком

28.11.2026. Владелец подтвердил, что студия ждёт все 30 пар. Последний положительный контроль записывает приглашение в локальную очередь. Доработка, ожидание и повтор того же решения не создают нового письма. Перед передачей почте студия сверяет актуального получателя и количество по действующим биркам и уже оформленным выдачам. Если 22 забрали, письмо после контроля остальных 8 приглашает только за ними. Для заказа сохраняются язык, фактически переданный текст, количества и результат. При отсутствии адреса, неоднозначном получателе или явном почтовом отказе решение доступно приёмщику. Неопределённый исход требует сверки руководителем. Схема 36 добавляет очередь и попытки уведомлений, сохраняет историю PDF и не создаёт рассылку по прошлым решениям. [Приёмка в двух браузерах](../../05-Test-Reports/s08-pickup-notification/README.md)

### S08 · Раздельные ящики для частных клиентов и организаций

29.11.2026. По решению владельца студия определяет отправителя по типу заказчика. Для B2C подтверждён info@reschuhe.de, для B2B ожидается отдельный адрес. Пока адрес направления не подключён, к отправке можно вернуться из карточки заказа. Исходный адрес и отправленный текст сохраняются в истории. Для проверки подключения руководитель может отправить одно служебное письмо из заказа на собственный ящик соответствующего направления. [Проверки в двух браузерах](../../05-Test-Reports/s08-mail-channels/README.md)

### S09 / F24 · Откуда берутся числа в итоге дня

29.11.2026. Руководитель видит реальный остаток в студии по этапам. Зарегистрированные изделия до согласования цены входят отдельным сегментом. Разделение партии заменяет её исходное количество частями. Выданные части переходят в показатель выдачи за берлинский день. Пары и штуки показаны отдельно. Открытые смены включают переходящие с прошлого дня. Переход от числа к заказу сохраняет причину и объём доработки. Доступ и данные проверены в обоих браузерах. [Результаты](../../05-Test-Reports/s09-day-summary/README.md)

### S09 / F37 · Срок заказа и доступность ресурсов

29.11.2026. Для срока, заданного датой, сохраняем точность до дня. Прогноз опирается на доступные плановые интервалы и зарегистрированную работу. Отдельно показываем физически пустые места и возможность загрузить новую партию в шкаф. [Проверка и основания дизайна](../../05-Test-Reports/s09-shift-plan/README.md)

### S09 / F35–F36 · Основание недельного сравнения

29.11.2026. Заказ относится к неделе полной выдачи по времени Берлина. Маржа по прямым затратам равна выручке без НДС за вычетом труда и материалов основной работы и доработки. Доля рассчитывается от общей выручки группы. Исправление цены относится к исходному заказу, исторические затраты сохраняются. Периоды и неполные исходные данные отмечены в отчёте. [Результаты](../../05-Test-Reports/s09-service-margin/README.md)

### S09 / F52 · Основание показателей качества

29.11.2026. Частота доработок — доля проверенных позиций услуги, которые вернули хотя бы раз. Позиция учитывается один раз для конкретной части партии. Число решений о возврате показываем отдельно. Темы и оценки берём из отзывов, записанных сотрудниками со слов клиентов. Претензия относится к исходной выдаче. [Сверка с заказами](../../05-Test-Reports/s09-service-quality/README.md)

### S09 / F53 · Источники сведений о состоянии системы

29.11.2026. Дату проверки восстановления берём из записи о проверке копии базы студии. Время отправки письма и результат сверки берём из истории попыток. При успешном повторе прежний сбой остаётся в истории. При неопределённом результате руководитель сверяет отправку до следующей попытки. Контрольное письмо показываем отдельно от клиентских. [Проверка в двух браузерах](../../05-Test-Reports/s09-system-health/README.md)

### S10 / F42 · Приложение запускает только закоммиченную сборку

05.12.2026. Установленное приложение работает из выгрузки `git archive` закоммиченной ссылки в `.release/` (вне Git). Рабочее дерево не запускается, поэтому ветки и тесты не меняют рабочую студию. Сервер слушает только 127.0.0.1. Занятый чужим процессом порт не освобождается. Подпись ad-hoc, нотаризации нет, приложение только для этого Mac. [Результаты](../../05-Test-Reports/s10-mac-app/README.md)

### S10 / F42 · Установка только после проверок релиза, копия данных до установки

05.12.2026, по замечаниям владельца. `app:package` прогоняет typecheck, lint, unit и build на выгруженной копии ссылки; при сбое ничего не устанавливается. Перед установкой делается `data:backup` в папку вне проекта с повторным открытием архива. `next-env.d.ts` генерируется Next.js и в Git не хранится, `check:workspace` отклоняет отслеживаемые сгенерированные файлы. [Результаты](../../05-Test-Reports/s10-mac-app/README.md)

### S10 / F42 · Запомненный вход руководителя и админа на этом Mac

05.12.2026, решение владельца. Mac общий для всех сотрудников. Решено:
- запоминать вход только Admin и Management, на 30 дней;
- подтверждать открытие только Touch ID, без запасного пароля Mac;
- хранить ключ в Связке ключей macOS без платной подписки Apple Developer.

Явный выход, смена пароля, ролей и деактивация завершают запомненный вход. Закрытие приложения его не завершает. Остаточный риск принят: без Developer ID Touch ID проверяет приложение, а не Secure Enclave. Человек, знающий пароль общей учётной записи Mac и умеющий работать с Терминалом, теоретически может прочитать ключ. Любой отпечаток, зарегистрированный в учётной записи Mac, открывает запомненный вход. Схема 39 (`remembered_devices`) вводится явной командой `npm run remembered:upgrade` с проверенной резервной копией. [Контракт](../04-Security/EMPLOYEE_ACCESS_IMPLEMENTATION.md), [результаты](../../05-Test-Reports/s10-remembered-sign-in/README.md)

### S11 · Решения встречи с руководителем 08.12.2026

09.12.2026 внесено по [файлу решений](../../04-Design-References/STAGE_11_NEW_DESIGN/MEETING_DECISIONS_2026-12-08.md). Владелец и руководитель студии разобрали новый вид Studio OS. Направление нового дизайна принято за основу, детали согласуются по ходу реализации. Решения обязательны.

**Меняют действующие правила:**
- **Аванс отменён (t2, p4).** Есть два способа: 100 % предоплата при приёме или полная оплата при выдаче, выбирает клиент. Сценарий частичной оплаты при приёме (F55/F56, «остаток») из приёма убирается. Уже выпущенные документы с авансом сохраняются и открываются как раньше.
- **Хранение (t12, p6).** Услуга занимает один день. После готовности обувь хранится 2 дня бесплатно, затем 1 € за каждые сутки. Значения задаёт руководитель в настройках. Это отменяет правило «30 дней бесплатно» (p1) и напоминания на 14 и 30 день: их нужно пересчитать под новый срок.
- **Реестр для бухгалтера пока только по студии (t10).** Частные клиенты, касса и перевод студии. Организации в реестр пока не попадают, их включение предусматривается на будущее.

**Остальные решения:**
- **Счёт по макету CInvoice (t1).** Реквизиты владелец вносит сам в настройках. Добавляется QR для оплаты: EPC/GiroCode из получателя, IBAN, BIC, суммы и номера счёта.
- **Экспресс (p5).** Доплата 50 % от цены выбранной услуги. Условия доступности (загрузка, сушка, срок) ещё нужно продумать и согласовать.
- **Подтверждение человека (a1).** Письма клиенту с ценой, реестр бухгалтеру и удаление данных всегда требуют подтверждения человека. В настройках это не отключается.
- **Маржа (d7 / S06).** Нужна понятная расшифровка формулы и источников прямо на экране.
- **Утверждены по макетам:** бирка (t3), подпись на iPad (t4), письма (t5–t9), внутренние уведомления (t11), табель PDF (t13), сводка недели (t14), 20 правил автоматики (a2, с новыми сроками хранения).
- **Открыты:** срок оплаты для организаций (m1), формат для бухгалтера (m3), ящик организаций (m4), выгрузка кассы (m5), цель доработок ≤ 5 % (p7), автоблокировка 5 минут (p8).

**Принцип владельца (PROMPT S11, 3а).** Бизнес-числа и расписания не зашиваются в код. Руководитель меняет их в «Настройках» и «Автоматике», у каждого изменения есть проверка, журнал и optimistic version. Изменение действует только вперёд.

### S11 · Ответы владельца и требования руководителя 09.12.2026

Источник: [PROMPT_S11_B](../../04-Design-References/STAGE_11_NEW_DESIGN/PROMPT_S11_B.md). Подтверждены ответы на 13 вопросов [аудита](../05-Development-Stages/STAGE_11_GAP_ANALYSIS.md) (раздел 7, подробности — в «Дополнении 09.12»).

**Главные решения:**
- **Тема** хранится в профиле сотрудника (схема 40), а не в браузере.
- **Хранение:**
  - НДС 19 %;
  - при предоплате плата за хранение выставляется отдельным документом;
  - плату можно отменить.

  Как считать сутки и кто отменяет плату — уточняется перед F59b.
- **Экспресс:** условия доступности (а)–(г) из аудита приняты. Основа 50 % и округление — уточняются перед F60.
- **Маржа:** показываются две строки, по прямым затратам и после накладных. Материал берётся по факту, норматив — рядом.
- **Письма:**
  - письмо «готово» без суммы уходит само;
  - письма с ценой отправляются по кнопке;
  - документ выпускает сотрудник нажатием;
  - автоматически повторяется только явный отказ почтового сервера.
- **QR:** `@zxing/library` (Apache-2.0) переносится в `dependencies`.
- **Нумерация счетов** остаётся текущей (RE-/AB-).
- **Резервная копия** делается ежедневно в 02:00, если приложение работает; иначе — при следующем запуске.
- **Реквизиты** (Steuernummer, USt-IdNr., IBAN, BIC, банк, владелец) владелец вносит сам. В коде, тестах и фикстурах только заглушки. Без реквизитов документ показывает заглушку и не выпускается окончательным там, где закон требует эти данные. Правило «> 250 €» остаётся в коде.
- **Вход по плиткам профилей** — по прямому решению владельца, включён по умолчанию:
  - до входа видны только имя на плитке и отметка «на смене»;
  - порядок плиток задаёт руководитель.

  Это меняет контракт доступа. Описание изменения уходит владельцу на подтверждение до F78.

**Принципы для всех частей S11:**
- У каждой цифры видно, что это, единица, период, «как посчитано» и переход к записям.
- Деньги и натуральные показатели не смешиваются ни в одной строке и ни на одной оси.
- Каждое событие записывается с автором, временем и устройством.
- Сроки, проценты и пороги — настройки F73.
- Основа закладывается под несколько студий: `studio_id` в новых таблицах со схемы 40 (F79).

**Новые функции:**
- F74 — смены и конец дня. Автозакрытие ставит плановое время с пометкой. Требования ArbZG — предупреждения, без блокировки.
- F75 — этапы пары и забытые отметки.
- F76 — склад и химия.
- F77 — новый обзор: «Заработано», «Получено», «Должны», «Оплачено вперёд», маржа строка за строкой. Заменяет и расширяет F63 и F68.
- F78 — вход по профилю, несколько сотрудников на одном Mac.
- F79 — ADR нескольких студий.

**Порядок частей:** F59a → F62 → F57 шаг 0 → F72 + F58 → F73 (схема 40) → F78 → F74 → F57 шаг 1 → F59b → F60 → F61 → F76 → F75 → F77 → F64 → F65 → остальные. ADR F79 — до схемы 40. Перед F74, F76, F77 и F78 владельцу присылается проект.

### S11 / F59a · Аванс убран, подписи стойки меняются в F65 (09.12.2026)

- **Аванс.** F59a принят владельцем. Новый аванс нельзя ввести ни на стойке, ни через API: сервер отвечает `INVALID_INPUT`. Счета с авансом, выпущенные раньше, не меняются. Их остаток закрывается полной оплатой. Схема не меняется.
- **Подписи стойки (решение владельца).** В F65, при перерисовке стойки, варианты будут называться «Предоплата 100 %» / «Vorauszahlung 100 %» и «Оплата при выдаче» / «Zahlung bei Abholung». Внутренние коды `paid` и `invoice` остаются прежними.

### S11 / F62 · Реестр бухгалтеру только по студии (09.12.2026)

- **Охват.** Реестр, CSV и ZIP содержат документы только по заказам частных клиентов (`orders.kind='B2C'`). Исправления относятся к исходному счёту и следуют за ним.
- **Включение организаций.** Набор каналов задаёт константа `REGISTER_CHANNELS`. В F73 она станет настройкой руководителя. Каналы входят в версию реестра.
- **Пометка охвата.** Охват указан на экране и в `Summen.csv`. В `Register.csv` у каждой строки есть колонка «Тип клиента». Новые колонки добавлены в конец, прежние остаются на своих местах.
- **Схема** не меняется.

### S11 / F57 шаг 0 · Цвета на токены модулей (09.12.2026)

- **Токены.** 463 литеральных цвета в 16 CSS-файлах заменены на 442 токена `--rs-os-<модуль>-<роль>-N`. Значения совпадают с прежними, токены объявлены на `:root` в начале своего файла.
- **Почему не на общие `--rs-os-color-*`.** Общие токены сцена Atelier переопределяет внутри себя, а цвета модулей — свои оттенки без совпадений. Привязку к темам делает шаг 1.
- **PDF.** Цвета трёх PDF собраны в `src/server/pdf/palette.ts` с прежними значениями.
- **Не переведены.** HTML писем и подписи: почтовые программы не поддерживают CSS-переменные.
- **Проверка.** Обратная подстановка совпала байт в байт. Вычисленные стили на 15 экранах в Chromium и WebKit совпали. Снимки совпали до пикселя, кроме показанного времени.

### S11 / F57 · Таблица токенов темы утверждена (09.12.2026)

[Сопоставление](../03-Design-System/F57_THEME_TOKEN_MAPPING.md): 442 модульных токена сводятся к 47 токенам темы. Решения владельца:
- **Тёмная тема.** «Бумажные» карточки становятся тёмными. Письма, бирка, PDF и подпись остаются светлыми.
- **Графики** переходят на палитру c1–c4.
- **`act-strong`** используется только как заливка под текстом. Линии и маркеры рисуются цветом `c2`.
- **Полупрозрачные токены** с альфой > 0,2 переносятся в `sf`/`sf2`, список показывается владельцу.
- **Контраст** всех пар «текст/фон» и «графика/фон» в обеих темах проверяется скриптом.

### S11 / F58, F72, F57 · Решения владельца по меню и теме (09.12.2026)

- **Меню** собирается в 4 группы макета.
  - Пункты без экрана скрыты.
  - «Организации» и «Письма» стоят в «Людях».
  - Переход по разделам — клавиши `g` + буква; сочетание видно в подсказке и в ⌘K.
  - «Финансы» до F77 в «Деньгах».
  - «Выдача» сразу ведёт на стойку выдачи в списке заказов (`/orders#pickup`), без нового экрана.
  - «Графики» показывают настоящий отчёт о марже. Учебный пример получает надпись «Пример — не данные студии».
- **Тема до F73 всегда светлая.** Тёмная проверяется тестами и снимками. Выбор темы — личная настройка сотрудника после схемы 40.
- **Вуали с альфой > 0,2:** 6 заливок переносятся в `sf`/`sf2`/`sel`, 4 линии и штриха — в `mu`/`bd`.
- **Порядок:** F57 шаг 1, затем F72 + F58.

### S11 / F57 шаг 1 · Светлая и тёмная тема на общих токенах (09.12.2026)

- 47 токенов темы живут в `src/app/theme.css`. Все 442 модульных токена ссылаются на них, буквальных цветов в CSS модулей нет.
- До F73 приложение всегда светлое: `<html data-theme="light">`. Тёмная тема включается атрибутом только в тестах и на снимках, выбора в интерфейсе нет.
- Колонка навигации тёмно-изумрудная (`rail`) в обеих темах.
- Превью письма и бирка выдачи используют 6 постоянных токенов `--rs-os-paper*` и светлые в обеих темах. Письмо, PDF и страница подписи не тронуты.
- Роль токена выбирается по использованию, а не по значению. Текст — только из текстовых токенов, это проверяет юнит-тест. Отступления от таблицы шага 0 перечислены в отчёте `05-Test-Reports/s11-f57-step1-themes/README.md`.
- `champagne-strong` — только заливка под текстом `on-champagne`; полосы и маркеры рисуются `c2`.

### S11 / F58 · «Приём» до экрана F65 (09.12.2026, владелец)

- Заказ начинается с карточки клиента, поэтому пункт «Приём» ведёт на `/customers#intake` с фокусом в поле поиска клиента, как «Выдача» ведёт на поле бирки.
- Подсказка: «Найти или добавить клиента и начать заказ» / «Kunden suchen oder anlegen und Auftrag beginnen». Право `orders:create`, клавиши `g n`.
- В F65 пункт получит свой экран приёма.
- Счётчик Мастерской в DEMO выключен: DEMO не читает данные студии.
- `--rs-os-font-onest` не считается неопределённым: его задаёт `next/font` в `layout.tsx`.

### S11 / F72 + F58 · Принято владельцем (10.12.2026)

- Вход и меню проверены владельцем, версия принята. Выпуск `3c87b54c56c1` установлен после резервной копии.
- Каждая новая сборка просит у macOS доступ к папке «Рабочий стол»; без разрешения приложение не запускается. Разрешение даёт владелец, затем проверка запуска.

### S11 / F79 · ADR нескольких студий (10.12.2026, принято владельцем)

- Предложен вариант B: база в каждой студии, центральный обзор владельца по подписанным пакетам без персональных данных клиентов. [ADR](../01-System-Architecture/ADR-multi-studio.md).
- Уже со схемы 40: `studio_id TEXT NOT NULL DEFAULT 'main'` в каждой новой таблице; настройки по уровням «сеть», «студия», «сотрудник».
- Номера: код студии после префикса; Розенхайм без кода, старые номера не меняются. Существующие таблицы не мигрируются.
- Принято владельцем 10.12 с дополнением: раздел 5а о доставке сетевых настроек подписанным пакетом и о расхождении значений. Остальные вопросы ADR — до второй студии.

### S11 / F73 · Настройки руководителя и «Мой вид», схема 40 (10.12.2026, владелец)

- План схемы 40 одобрен с двумя правками: GLOB проверяет всю строку `studio_id` и ключа (тест: `main!x` и ключ с пробелом отклоняет база); раздел 5а в ADR.
- Меняет настройки только Management; Admin видит без изменения.
- Автоблокировка остаётся 15 минут до F78; 5 минут включаются вместе с плитками профилей.
- Язык из «Моего вида» главнее языка экрана входа. Язык хранится только в `employee_accounts.locale`, колонки `locale` в `employee_preferences` нет.
- Настройки только сокращают потолки политики доступа: `min(политика, настройка)`; пока значение не менялось, действует политика из кода.
- Вкладка «Резервная копия» заменена на «Система»: данных о копиях в приложении нет, они и расписание переходят в F70.
- Миграцию основной базы студии запускает владелец (`npm run settings:upgrade`), после verify, отчёта и слияния.

### S11 / F73 · Принято владельцем, схема 40 на основной базе (10.12.2026)

- Владелец принял F73 и три отклонения: вкладка «Система» вместо «Резервная копия», язык только в профиле, заголовок «Настройки».
- Перед миграцией: приложение закрыто, проверенная резервная копия схемы 39 в `~/ReSchuhe-Backups`.
- `npm run settings:upgrade`: схема 39 → 40, 90 прежних таблиц сохранены, восстановление копии проверено, целостность ok, нарушений внешних ключей 0.
- Выпуск `2f8bf44017b9` установлен; сессия `ok: true`, 12 экранов отвечают 200, сервер только на `127.0.0.1:4317`. Владелец проверил «Правила студии» и «Мой вид».


### S11 / F78 · Вход по плиткам профилей и автоблокировка 5 минут (10.12.2026, владелец)

- План утверждён: все 5 вопросов — «да». Схема остаётся 40, новых зависимостей нет.
- Плитки до входа показывают только имя и «на смене». Идентификатор плитки — непрозрачный HMAC, действует до перезапуска сервера. Ссылка «Mit Benutzername anmelden / Войти с логином» небольшая, внизу экрана.
- Порядок и скрытие плиток — настройка `access.profile-tiles`: JSON в `setting_values`, только активные сотрудники, без повторов. Включение плиток — `access.sign-in` (`tiles` / `login`). Обе на уровне студии, меняет Management. Редактор находится в «Правилах студии», а не в «Сотрудниках и правах»: там уже есть история и сброс настроек.
- Автоблокировка: умолчание 5 минут для всех ролей. «Сменить сотрудника» и ⌘⇧L оставляют смену открытой и запомненный Touch ID. «Выйти» Touch ID забывает.
- Дополнение владельца 1: общий лимит экрана — 10 неверных паролей за 10 минут по любым профилям приостанавливают вход по паролю для всех на 10 минут. Touch ID паузой не блокируется. Пороги — константы безопасности в коде. Каждая пауза — событие `SignInPaused`: попытки, профили, число неизвестных логинов без самих логинов. Паузы видны руководителю в «Требуют внимания» на «Сегодня»: отдельного экрана «Входящие» пока нет.
- Дополнение владельца 2: за 30 секунд до блокировки — предупреждение с «Продолжить». Несохранённые черновики (клиент, заказ, выдача) хранятся только в памяти сервера, 8 часов. Их получает один раз и только тот же сотрудник. Явный «Выйти» их удаляет. Не в базе, не на диске, не в браузере: схема не меняется, и в браузере по-прежнему хранится только язык.
- Продление сессии по активности срабатывает не чаще четверти времени простоя (не реже раза в минуту). Иначе при простое 1 минута «Продолжить» ничего бы не продлило.

### S11 / F78 · Доработка до слияния (11.12.2026, владелец)

- Руководитель может снять паузу входа досрочно: кнопка «Sperre aufheben / Снять паузу» в «Требуют внимания». Право — `settings:studio`, то есть Management. Нужно подтверждение с обязательной причиной. В журнал безопасности пишется `SignInPauseCleared` с автором, временем начала паузы и причиной. Пороги (10 / 10 мин / 10 мин) не меняются.
- «Повторное подтверждение» реализовано как окно подтверждения с причиной, без повторного ввода пароля: во время паузы руководитель может быть у стойки только по Touch ID.
- Пауза закрывает только вход по паролю. Возврат по Touch ID и проверки уже вошедшего сотрудника (повторный ввод пароля, смена пароля) идут по своим лимитам.
- «Сменить сотрудника» и блокировка не отзывают запомненный вход на сервере, «Выйти» отзывает.
- Блокировка в одной вкладке блокирует все вкладки этого браузера. Перед этим каждая вкладка того же сотрудника сохраняет свой ввод, сервер объединяет черновики по формам.
- Нестабильный WebKit-тест `customer-workspace.spec.ts:136` заведён как T-002 и разбирается после F78.
- Владелец подтвердил: пауза снимается через окно с причиной, без повторного ввода пароля. Задержанные запросы после смены сотрудника проверены настоящим перехватом сети. Потерянный до гидратации клик — T-003.

### S11 / F78 · Принято владельцем, выпуск 6b2e8c1 (11.12.2026)

- Ветка `feature/s11-f78-profile-sign-in` слита в main (`6b2e8c1`). Миграция не нужна, схема 40.
- Перед установкой сделана проверенная резервная копия схемы 40. Выпуск `6b2e8c1b7de9` установлен; сессия `ok: true`, 12 экранов отвечают 200, сервер только на `127.0.0.1:4317`, экран входа с плитками.
- Владелец проверил установленное приложение, включая Touch ID на плитке, и принял F78.

### S11 / T-003 · Клик до гидратации (11.12.2026, владелец)

- Подход принят: клик по кнопке до гидратации задерживается встроенным скриптом корневого layout и повторяется после неё. Отправка формы до гидратации останавливается.
- Страховки владельца: повтор только в пределах 3 с от клика, только при тех же тексте и `aria-label`, только когда React подключён к этой кнопке. Иначе клик сбрасывается.
- По F74: конец смены берётся из настройки по дням недели; при идущей работе таймер сначала ставится на паузу.

### S11 / T-002 и T-003 · Итоги разбора (11.12.2026)

- **T-002:** сообщения «due to access control checks» — это то, как WebKit под Playwright отмечает запросы уходящей страницы, отменённые переходом. Ошибкой приложения это не считаем. Тест собирает ошибки страницы после загрузки проверяемого экрана.
- **T-003:** перехват кликов снимается в `useLayoutEffect`, повтор идёт отдельной задачей. Первая версия (снятие в `useEffect`, синхронный повтор) иногда стирала ввод в WebKit.

### S11 / F74 · Проект и схема 41 одобрены (11.12.2026, владелец)

Источник: [`PROMPT_F74.md`](../../04-Design-References/STAGE_11_NEW_DESIGN/PROMPT_F74.md), [проект](../05-Development-Stages/S11_F74_SHIFT_CONTROL_PLAN.md).

**Рабочее время:**
- Пн–Пт 08:00–17:00, Сб и Вс выходные. Всё это — настройки «студии» F73 с журналом и действием вперёд.
- Праздники Баварии (Rosenheim, 13 дней) встроены. Подвижные считаются кодом от даты Пасхи. Mariä Himmelfahrt включён и выключается отдельно. 8.8. и Buß- und Bettag не входят.
- 24.12. и 31.12. по умолчанию закрыты («не официальный праздник»). Для любой даты можно задать сокращённый день.
- Подтверждение списка праздников на следующий год — по напоминанию в декабре.

**Смена:**
- Предупреждение за 5 минут: окно с текстом DE/RU и звуком. Звук — настройка студии `shifts.warning-sound`, по умолчанию включён; `employee_preferences` не меняется.
- Без действий смена закрывается ровно в плановый конец. При идущей работе сначала пауза таймера.
- Ранний старт и старт вне рабочего времени идут тем же потоком, что и переработка. Страховка вне рабочего времени: 10 ч / 23:59.
- Отклонённая переработка после планового конца закрывает смену в момент решения, часы «не одобрена».
- Неотвеченная переработка закрывает смену в запрошенное «до», руководителю раз в день напоминание.
- ArbZG — только считать и показывать.

**Сверка руководителя:** недельная (Пн 09:00) и месячная (первый рабочий день, 09:00), с неизменяемыми отметками.

**Заместитель:**
- Хранится как настройка F73 `roles.deputies`, права по пунктам, по умолчанию не назначен. Отметка отсутствия руководителя — `roles.manager-absences`, при ней случаи сразу у заместителя; без неё — через 30 минут или если руководитель не на смене.
- Заместитель не решает свою переработку и не меняет настройки.
- Каждое решение хранит роль: `decided_as`, `marked_as`, `closed_as`, `delegated_decisions`.

**Схема 41:** 8 таблиц только с добавлением строк, все с `studio_id`: `shift_plans`, `overtime_cases`, `overtime_decisions`, `shift_auto_closures`, `shift_auto_pauses`, `review_marks`, `review_closures`, `delegated_decisions`. `shifts:upgrade` отказывается работать при открытых сменах. Миграцию основной базы — только вместе с владельцем.

**Обязательные тесты:** гонка ручного и автоматического закрытия в одну секунду — одна отметка конца без ошибки; после перезапуска приложения автозакрытие не дублируется.

**Деньги (основа F66):**
- По умолчанию доступ к деньгам только у руководителя. Уровни: нет, касса стойки, документы, отчёты без себестоимости, полный.
- Действующие сотрудники стойки получают «Кассу стойки» записью «выдано при переходе». Новому сотруднику стойки галочка предлагается по умолчанию. Без роли стойки — ничего.

**Отложено:** S12 «Сквозная проработка» — только план, начинается после закрытия S11.

### S11 / F65 · Приём на одном экране: проект одобрен (13.12.2026, владелец)

Источник: [проект](../05-Development-Stages/S11_F65_INTAKE_PLAN.md).

**Порядок.** F65 «Приём» идёт раньше F59b. Выдача по бирке выделена в F65b и начинается после приёмки F65.

**Экран.** Пара регистрируется на одном экране, без шагов. Разделы на экране только визуальные. Макет `VisionIntake` даёт вид, но его шаги и кнопка «Дальше» не переносятся. Сейчас регистрация занимает 44 действия, в проекте — 20. Короткий приём сокращается с 24 до 7 действий.

**Ответы владельца:**
1. **Срок.** Следующий рабочий день в то же время, но не позже закрытия студии. Пример: пятница 14:00 → понедельник 14:00. Правило — настройка руководителя. Если мастера или сушка перегружены по плану смены F37, при приёме показывается предупреждение.
2. **Полки.** Вместимость задаётся для каждой полки в «Студия и полки», по умолчанию 4 пары. Переполненная полка не предлагается.
3. **Фото до «Принять».** Снимки сразу пишутся на диск в отдельную папку черновиков. Если заказ не принят, они удаляются через 24 часа, а при отмене — сразу. Каждое удаление записывается в журнал.
4. **«Оплата при выдаче».** Счёт к оплате выпускается при приёме, как сейчас.
5. **Объём.** На новом экране — частные клиенты и пары. Организации, партии и сумки оформляются через карточку, как сейчас.
6. **Тариф по виду обуви.** Тариф предлагается как подсказка: он виден и меняется одним касанием. Соответствие «вид → тариф» — настройка руководителя. По умолчанию:
   - сапоги, ботинки, ботильоны, трекинговые → L;
   - размер до EU 30 включительно → S;
   - остальное → M.
7. **Скан AS-номера на приёме.** Открывает повторный визит пары (S09) с уже заполненными данными.

### S11 / T-004 · Ввод сразу после открытия панели (13.12.2026)

- Причина T-004 — не смена языка. Фокус ставился в поле через кадр после показа панели, и нажатия, пришедшие в этот промежуток, терялись. Черновики F78 и повтор клика T-003 не причастны.
- Решение владельца: исправить в программе, а не только в тестах. Сканер бирок вводит код за миллисекунды, а приложение студии работает на WebKit.
- Панель клиента и поля меню F58 («Приём», «Выдача») ставят фокус сразу, в момент показа. Тест «как сканер» проверяет три поля: новый клиент, поиск на «Приёме», бирка на «Выдаче».
- Ручную проверку владелец делает в приложении после выпуска.
- 13.12: T-004 принята владельцем после проверки в приложении, выпуск `d7656bd2ea98`. Падение «вход второго сотрудника за 5 с» при повторе — завести T-005.

### S11 / F74 · Приёмка и выпуск (13.12.2026, владелец)

- F74 принят и слит в `main` (`8d3b6c6`). Основная база переведена на схему 41 вместе с владельцем после резервной копии с проверкой. Выпуск `8d3b6c6b991b` установлен.
- T-004 (WebKit: после смены языка пропадает имя нового клиента) — первая задача, до F59b: возможна потеря данных на стойке.

### S11 / F74 · Замечания владельца перед слиянием (13.12.2026)

- 24.12 и 31.12 — студия закрыта (значение по умолчанию подтверждено).
- Отчёт часов: без смен F74 в периоде план — «—», не 00:00:00.
- Табель не утверждается, пока есть переработка без решения, как при открытой смене и ожидающей поправке. Сообщение со ссылкой на запрос.
- Новая настройка студии `workday.planned-break-minutes` (60 мин, 0–120) вычитается из плана рабочего дня. День со сменой берёт значение на момент её начала, день без смены — на его плановый конец: смена настройки не открывает утверждённые табели. Без изменения схемы.
- `shift-amendments` идёт на тестовых часах сервера со сдвигом (`offset:` в `workday-time`); verify не зависит от времени запуска.
- В план S12 внесены отпуска и больничные (уменьшают план, не недоработка).

### S11 / F74 · Реализация (12.12.2026)

- Плановое окно смены записывается при старте (`shift_plans`, версия = сумма версий трёх настроек рабочего дня); дальнейшие правила читают записанное окно.
- «Раньше плана» и «вне рабочего времени» — только «одобрить / отклонить», без изменения времени. Отклонённый случай «вне рабочего времени» закрывает смену в момент решения.
- Предложение переработки вне рабочего времени — немодальная строка в полосе смены, не окно.
- Блок F74 в табеле только у периодов со сменой, начатой на схеме 41: данные, `digest` и утверждения прежних периодов не меняются; решение после утверждения требует новой редакции.
- Отчёт часов: план, факт, переработка одобренная / не одобренная / ожидающая; без сумм. У сотрудников без смен F74 план 0 — вопрос владельцу.
- Команда обновления — `shift-control:upgrade` (в плане — `shifts:upgrade`); отказ при открытых сменах.
- 24.12 и 31.12 по умолчанию закрыты (ответ владельца был заготовкой) — ждёт подтверждения.


### S11 / F80 и F81 · Удаление данных и защита системы (14.12.2026, владелец)

Источник: [PROMPT_F80_F81](../../04-Design-References/STAGE_11_NEW_DESIGN/PROMPT_F80_F81.md). Оба — **проекты без кода**, каждый ждёт «да» владельца. Порядок: T-006 и F65.1 с выпуском → аудит F81 (только чтение) → проекты F80 и F81 → F65b и остальной S11.

Главный принцип:
- **Удаляет только руководитель.** Ни сотрудник без права, ни администратор, ни ИИ-агент (включая Claude Code), ни скрипт, ни техник не удаляют и не меняют рабочие данные в обход приложения.
- **Ничего не уходит с этого компьютера:** данные, ключи, пароли и резервные копии в облако не уходят. Исключение — явно разрешённое владельцем: приватный `origin` с кодом без данных.
- **Нет «чёрных ходов»:** скрытого адреса, параметра URL, команды или режима отладки, дающего доступ к базе или обход прав.
- Удаление и защита соответствуют DSGVO и GoBD; руководитель видит и контролирует всё.
- Абсолютной защиты нет. Цель — многослойная: обход требует физического доступа к Mac **и** паролей владельца, любая попытка вмешательства заметна в журнале, который нельзя незаметно изменить.

F80 · Управление данными и удаление:
- Для каждой таблицы: удаляется полностью / корзина / обезличивается / не удаляется никогда (с причиной).
- Полностью удаляется то, что не стало учётом: черновики приёма без документа, оплаты, бирки и номера; клиенты без заказов; фото без принятого заказа; брошенные черновики F78.
- Не удаляется, только исправляется (GoBD): выпущенные документы и счета, оплаты, реестр бухгалтеру, утверждённые табели, журналы смен, журнал безопасности. Исправление — корректировка или сторно с причиной.
- Запрос на удаление (DSGVO) от клиента или бывшего сотрудника: есть документы со сроком хранения → обезличивание (имя, телефон, почта, адрес, фото, подписи), суммы и номера остаются; документов нет → полное удаление. Показывать «удалить можно будет после …».
- Будущий кабинет EPASS: в F80 только поток запроса «удалить мою учётную запись» → «Внимание» руководителя → обработка по правилам → подтверждение клиенту. Сам кабинет — отдельно.
- Право `data:delete`, делегируемое по F66, по умолчанию никому. Каждое удаление: обязательная причина, повторное подтверждение личности (пароль или Touch ID не старше 5 минут), запись в журнал (кто, когда, что, почему, сколько).
- Корзина 30 дней (настройка 7–90), восстановление одной кнопкой; окончательное удаление по сроку или «Удалить навсегда» с повторным подтверждением.
- Экран «Данные и очистка» в Настройках: кандидаты, фильтры, удаление по одной или отмеченных, корзина, журнал удалений, запросы DSGVO со сроком ответа (месяц). Раз в неделю во «Внимании» — одна строка о мусоре и ожидающих запросах. Предварительный просмотр последствий.
- Технически: удаление и обезличивание — новые события, журналы «только добавление» не нарушаются. Физическое удаление — только для данных вне учёта и для личных данных при обезличивании, отдельной командой сервера. Только через сервер приложения: никакого npm-скрипта, CLI, адреса без входа или «режима администратора». Тест перебирает все API и скрипты.
- Предложить формулировку исключения к правилу `AGENTS.md` «не удалять и не перезаписывать данные». Схема — отдельным планом миграции.

F81 · Защита системы:
- Шаг 1 — аудит только чтением: `03-Documentation/04-Security/S11_F81_SECURITY_AUDIT.md`, восемь угроз (стойка, сотрудник, техник с доступом к Mac, кража Mac или диска, сеть, ИИ-агенты, облачная синхронизация, зависимости). Для каждой: что защищает, чего нет, риск, предложение. Обязательно: iCloud «Рабочий стол», FileVault, брандмауэр, удалённый вход и общий экран, автообновления, учётные записи macOS и администраторы, шифрование копий и Time Machine, права `02-Studio-Data`, ослабляющие режимы в коде, npm-скрипты с записью в рабочую базу, разрешения Claude Code.
- Шаг 2 — проект по приоритету с оценкой: шифрование базы и фото (ключ в Связке ключей этого Mac), журнал с цепочкой хэшей, скрипты обслуживания только с авторизацией администратора macOS, технический запрет ИИ-агентам (deny в `.claude/settings.json`), рекомендации macOS владельцу, копии только на зашифрованный внешний диск, сеть только 127.0.0.1 (PWA по Wi-Fi — позже отдельно), `npm audit` и закреплённые версии, тесты «как взломщик» в `verify`.
- Системные настройки macOS агент не меняет, только описывает владельцу.
- 14.12, проверка iCloud первой (только чтение): iCloud Drive включён, но «Документы и Рабочий стол» **не синхронизируются** — в iCloud Drive нет папок `Desktop` и `Documents`, `~/Desktop` — обычная локальная папка, не связанная с iCloud. Подробно — в аудите.

### S11 / T-006 · Подпись камеры (13.12.2026, владелец)

- Приоритет высокий: от `ReSchuhe Studio Camera.app` зависит «Kamera» на приёме. Владелец проверяет приём 13.12 без создания заказа (существующий клиент, камера, черновик, отмена), реальный заказ — 14.12 с первым клиентом.

### S11 / F65.2 · Фото пары: миниатюры и галерея (14.12.2026, владелец)

- Фото пары видны сразу при открытии карточки; «Добавить фото» — отдельная кнопка, только добавляет.
- Миниатюры в форме снимка, без обрезки в квадрат, в одну строку с переносом, под каждой — короткая подпись. Длинная сторона — **100 px**: на экране студии (MacBook Pro 16", 1728 × 1117 точек, ширина панели около 34,6 см) 1 см ≈ 50 CSS px, поэтому ориентир владельца 76 px — это около 1,5 см, а «около 2 см» — 100 px. Значение — константа `PHOTO_THUMB_LONG_SIDE`, его легко поменять.
- По щелчку — галерея поверх карточки: снимок целиком, стрелки на экране и ← →, Esc и «Закрыть», счётчик «3 / 8» и подпись, свайп на сенсорном экране. Миниатюры загружают малое превью (480 px), галерея — рабочую копию (до 2400 px). На экране приёма у черновика есть только превью — галерея показывает его.
- Один общий компонент `src/photos/photo-strip.tsx` во всех шести местах: карточка пары в заказе, паспорт AS, очередь работ, экран приёма, выбор фото для карты заказа, запросы по фото. Хранение фото и база не меняются.

### S11 / F65.3 · Плавность фото и общие правила движения (15.12.2026, владелец)

- Причины рывков (найдены до правки): в галерее у картинки был `key` по фото, поэтому при листании на её месте показывалась строка «Загрузка…»; высота окна зависела от снимка и длины заголовка; соседние фото не загружались заранее. Карточка при фильтре и «прежних версиях» заменялась строкой «Загрузка…» до ответа сервера, строка запросов сбрасывалась, превью скачивались заново.
- Галерея — одна неподвижная рамка: размер из окна, заголовок — две строки, стрелки по краям рамки; меняется только изображение. Соседние фото загружаются заранее; следующее подменяет текущее только когда готово.
- Фильтр ракурса и «прежние версии»: прежние фото остаются до прихода новых; уходящие миниатюры гаснут, новые появляются, оставшиеся плавно переезжают; высота блока меняется плавно; превью не скачиваются повторно, пока экран открыт (только в памяти, без кэша браузера).
- Токены движения в теме: `--rs-os-motion-fast / normal / slow` = 150 / 200 / 250 мс, кривые `ease-standard / enter / exit`; не больше 300 мс. При «Уменьшить движение» длительности 0, анимаций нет.
- Только CSS и WAAPI. View Transitions не используются, хотя системный WebKit (Safari 27.2) их поддерживает: правило проекта запрещает снимки View Transitions на экранах с личными данными.
- Закрытие галереи по действию пользователя — короткое обратное движение (200 мс): снимок возвращается к миниатюре. Это отступление от прежнего правила «закрытие без ожидания» сделано по требованию владельца и только для закрытия пользователем; при потере доступа компонент удаляется сразу, вместе со снимками.
- Остальное приложение — только список с предложениями, без правок: `03-Documentation/03-Design-System/S11_F65_3_MOTION_AUDIT.md`.

### S11 / F80, F81 · Аудит безопасности и проекты защиты (18.12.2026, владелец)

- Аудит F81 (только чтение) принят: `03-Documentation/04-Security/S11_F81_SECURITY_AUDIT.md`. `npm audit` разрешён и выполнен только на чтение; уязвимости `cross-spawn` (только Windows) и `minimatch` (только разработка) **пока не обновлять**.
- Time Machine на зашифрованный диск, выключение приёмника AirPlay и скрытый режим брандмауэра владелец настраивает сам по инструкции в отчёте аудита.
- Проект F81 `S11_F81_PROTECTION_PROJECT.md`:
  - **а) да, вариант А** — технический запрет ИИ-агентам на рабочие данные; резервную копию и сборку выпуска запускает владелец двумя командами, агент проверяет только результат. Правило «Слияние и выпуск» в `AGENTS.md` заменено (вместо правила от 14.12).
  - **б) да** — копии на зашифрованном внешнем диске; начинаем с одного диска; копия раз в день в конце смены; диск покупает и подключает владелец.
  - **в) да** — цепочка хэшей журналов и журнал скриптов `*:upgrade`; миграция схемы 42 — только вместе с владельцем, с резервной копией и проверкой восстановления.
  - **г) отложено** до перехода на отдельный сервер в студии: данные дважды не переносим.
  - **д) отложено**, решения по каждому пункту позже.
- Проект F80 `S11_F80_DATA_MANAGEMENT_PROJECT.md`: **да**, после F81 «а» и «в». Сроки хранения — ENGINEERING DEFAULT до подтверждения налоговым консультантом владельца.
- Порядок: F81 а → б → в → F80. Реализация — только по отдельному сообщению владельца.

### S11 / F81 а · Технический запрет для ИИ-агентов (18.12.2026, владелец)

- **«а» закрывает обычные и случайные обращения ИИ к данным, но не является границей безопасности.** Документация Claude Code прямо говорит это и о правилах `deny`, и о песочнице команд. Граница — раздельные учётные записи macOS (пункт «г»), отложено до отдельного сервера в студии.
- Три слоя: `permissions.deny` в `.claude/settings.json` (чтение и запись рабочих данных, копий, баз в выпусках, `.env`; команды `sqlite3`, `*:upgrade`, `storage:init`, `staff:*`, `data:backup`, `app:package`, восстановление владельца); песочница команд оболочки с `allowUnsandboxedCommands: false`; хук `PreToolUse` `.claude/hooks/f81a-deny.mjs` (ловит `bash -c`, `/bin/cat`, прямой запуск скриптов).
- `*.sqlite*` и `*.db` запрещены не везде, а только в местах рабочих данных: правила чтения переходят в песочницу, и общий запрет сломал бы `verify` на синтетических базах в `.test-work`.
- Защита самих замков: запись и правка `.claude/settings.json`, `.claude/settings.local.json`, `.claude/hooks/**`, `~/.claude/settings.json` агенту запрещены; меняет их только владелец.
- `allowUnsandboxedCommands` — сначала в проектном файле; если не держится — в `~/.claude/settings.json`, после проверки, что это не мешает проекту ReSchuhe-Web без песочницы.
- Команды владельца через `!` (`data:backup`, `app:package`) не должны блокироваться — входит в проверку.
- `verify` вне песочницы — решение владельца по результату проверки.

### S11 / F81 а · Полный verify запускает владелец (18.12.2026, владелец)

- Проверка замков в новом сеансе: ни одна попытка не прошла; песочница проверена отдельно, косвенным путём ([отчёт](../../05-Test-Reports/s11-f81a-agent-deny/README.md)).
- В песочнице агента `npm run verify` падает на двух модульных тестах с локальными инструментами macOS (камера, HEIC/JPEG); вне песочницы они проходят (17 из 17).
- Решение (вариант 1): песочница остаётся без исключений, `sandbox.network.allowLocalBinding` не включается. Агент гоняет в песочнице `typecheck`, `lint` и отдельные тесты; полный `verify` перед слиянием запускает владелец через `!`, агент читает только его вывод и записывает итог в отчёт.
- Отклонено: исключить `verify` из песочницы — агент мог бы изменить тест и запустить его вне песочницы, это ослабляет F81 «а».
