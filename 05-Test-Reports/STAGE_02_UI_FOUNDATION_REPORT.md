# STAGE 02 — Operational UI Foundation & Application Shell

4 ноября 2026 · Europe/Berlin.

**STAGE 02 — READY FOR OWNER REVIEW**

Работающий интерфейсный фундамент реализован в существующем локальном приложении. Этап завершён для проверки владельцем; приём реальных заказов, авторизация сотрудников и production readiness не заявляются. Следующий этап не начат.

## 1. Основание и изученные материалы

Исходный PROMPT 003 и согласованное дополнение; README, PROJECT_STATUS, AGENTS обоих уровней, PROJECT_RULES, DECISION_LOG, архитектура системы/домена/хранения/.app/прав/DE-RU/UX/навигации, Stage01-отчёт и текущий Stage00-код. Прочитаны локальные руководства установленного Next.js по layout/pages, dynamic params и pathname. Применены UI/UX и React-рекомендации без смены стека.

Визуальная основа — уже зафиксированные ReSchuhe 8785 и локальный Onest. Публичный сайт не изменялся и его CSS не импортировался. Повторное полное исследование сайта/юридического блока не выполнялось.

## 2. Реализованный результат

Одна ApplicationShell в корневом layout: Sidebar, Topbar, Development, DE/RU, DEMO-контроль, одна main и footer. Существующий LocalizationProvider сохранён. Error/404 не создают вторую оболочку. Корень `/` перенаправляет на `/operations`.

11 маршрутов: `/operations`, `/customers`, `/organizations`, `/orders`, `/processing`, `/documents`, `/invoices`, `/communication`, `/finance`, `/reports`, `/settings`. Реестр отделяет available/demo/planned от будущих прав. Детали валидируют допустимую пару workspace/DEMO-ID; неизвестная запись дает 404.

DEMO выключен по умолчанию. Типизированный read-only источник содержит только явно синтетические записи. Нет SQL, файловых операций, сетевых вызовов, бизнес-команд, постоянного хранилища или отдельной БД в DEMO-слое. Только язык сохраняется в localStorage.

## 3. Проверенные операционные связи

- B2C: постоянный клиент, два разных визита, одна подтверждённая физическая пара с разными OrderItem/WorkLot. История пары открывается отдельным диалогом.
- B2B: организация и подразделение, 30 пар = 5 индивидуальных + 25 анонимных; готовность 5 + 17 = 22, ещё 8 в обработке. Анонимная группа не получает вымышленных паспортов.
- Оплата not-recorded отдельно от готовности/выдачи; настоящие суммы и платежи не создаются.
- Поиск, тип B2C/B2B, фильтры, сортировка заказов, выбор партии и возврат к исходному списку реально работают над DEMO.
- Переход Order → Processing передает выбранный order; общий список и Organization Workspace используют того же контрагента.
- Черновики сохраняются отдельно по клиенту в памяти. DE/RU, закрытие/повторное открытие и переход к другому клиенту не уничтожают ввод. Выход из DEMO/reload сбрасывает его явно.
- Локальная проверка количества сохраняет неверный ввод и показывает связанную ошибку. Она не является сохранением/приёмом заказа. Бизнес-команда отключена с объяснением.
- Empty, filtered-empty, planned, явно симулированные error/loading и reset различимы. Сброс примера ошибки сохраняет фильтр.

## 4. Компоненты и бренд

Button, TextInput, Select, FormField, Checkbox, Badge, PageHeader, StatePanel, Dialog, DataTable; LanguageSwitcher и TechnicalStatus. Нативные элементы и HTML dialog обеспечивают клавиатурное управление; Escape и возврат фокуса проверены. Переключатель языка также есть внутри modal, где фон правильно inert.

Семантические цвета, поверхности, текст, границы, selected/status, типографика, размеры/spacing/radius/motion определены в globals.css. Основной контрол 44 px, короткая обратная связь 140 ms. Onest загружается локально и фактически используется; основной текст не зависит от CDN. Рекламные Toss/Book/TRACE/scroll-сцены не перенесены. Вместо имитации официального SVG используется текстовая марка.

## 5. Локализация

Расширены существующие типобезопасные DE/RU-словари, немецкий fallback сохранён. Нет второй i18n-системы. Язык синхронизирует html lang и title, сохраняется после перезапуска браузера и работает при запрете localStorage. Технические ID, количество и введённые данные не переводятся/не перепарсиваются. Даты используют существующий Europe/Berlin Intl formatter.

## 6. Счета и коммуникация

Маршруты и честные planned-состояния реализованы. INVOICING_AND_COMMUNICATION_SCOPE фиксирует: один счёт/несколько заказов, отдельные состояния документа/файла/передачи/оплаты, frozen-версия вложения, неопределённая доставка и безопасный повтор, provider boundary, E-Kasse/privacy/legal review. Нет реальных счетов/номеров, генератора E-Rechnung, SMTP/IMAP/API, отправки или входящих писем.

## 7. Выполненные проверки

Полный `fnm exec --using=24.19.0 npm run verify` — **PASS**, финальный exit 0. Полный вывод — STAGE_02_VERIFY_OUTPUT.txt.

| Проверка | Результат |
| --- | --- |
| Next typegen + TypeScript strict | PASS |
| ESLint, ноль warnings | PASS |
| Unit: 6 файлов / 62 теста | PASS |
| Workspace/ignore/no remote/очевидные secret patterns | PASS; не полный security audit |
| Production build | PASS |
| Chromium: 16 сценариев, 0 failed/skipped/flaky | PASS |
| Dev/start: по два запуска/остановки, loopback и освобождение порта | PASS |
| Локальные данные после navigation/DEMO/lifecycle | PASS: байты и mtime без изменений |
| Исходные 3 файла данных и package-lock | PASS: SHA-256 совпали с baseline |
| Внешние ресурсы заблокированы, все 11 маршрутов доступны | PASS |
| Host/Origin/security headers/закрытый путь БД | PASS |
| DE/RU + 390/768/1512; короткие 1366×768 и 1440×560 | PASS |
| Keyboard, modal/drawer Escape/focus return, reduced motion | PASS |
| Axe в покрытых состояниях | PASS, 0 violations; не полное WCAG-соответствие |
| 200% масштаб текста | PASS; это не browser zoom |
| Ручной in-app browser: DEMO → клиент → черновик, font, dialog | PASS, ошибок console не обнаружено |

Тесты Stage00 актуализированы для нового обзора, защитные инварианты сохранены. Исторические 32 бизнес-сценария Stage01 остаются NOT EXECUTED: их не заменяют эти UI-тесты.

## 8. Ошибки, исправленные по проверке

1. Проверка выявила, что CSS-переменная Tailwind не применяла реальный Onest к body. Подключение исправлено; тест загруженного FontFace и computed font прошёл.
2. Контекстная ссылка из B2C-заказа в Processing первоначально не выбирала его. Передача orderId исправлена и проверена регрессией.
3. Возврат организации из общего списка первоначально терял источник списка. Сохранён origin и фильтры.
4. Один общий draft заменял ввод предыдущего клиента. Теперь drafts по customerId; регрессия A → B → A прошла.
5. При визуальном осмотре dialog был смещён к краю из-за CSS reset. Добавлено центрирование; повторный браузерный осмотр подтвердил результат.
6. Устранён неиспользуемый импорт и обновлены неоднозначные селекторы заголовков/навигации в тестах.

После изменений полный verify выполнен заново; окончательный лог содержит успешный итог.

## 9. Производительность и устройство

Проверено локально на Apple M2 Pro, 16 GiB RAM (сведения прочитаны системным инструментом). Новых зависимостей 0, lockfile не изменён. Суммарный объём файлов `.next/static` приведён в STAGE_02_CHECK_RESULTS.json: это все JS/CSS assets сборки, а не загрузка одной страницы. Реальный FPS, задержки ввода, memory profile и сравнительный before/after benchmark — NOT VERIFIED. Нет непрерывных анимаций и тяжёлого графического runtime.

## 10. Screenshot evidence и визуальный осмотр

PNG находятся в этой папке, созданы реальным Chromium. Проверены обзор/типографика/переносы, таблицы, narrow layout, DEMO, error и dialog. В in-app browser дополнительно проверены реальный Onest, отсутствие console errors и центрирование диалога. Полностраничные снимки содержат поведение sticky-оболочки в момент capture; они не измеряют FPS.

- [Desktop DE](stage-02-desktop-de.png)
- [Desktop RU](stage-02-desktop-ru.png)
- [Mobile DE](stage-02-mobile-de.png)
- [Mobile RU](stage-02-mobile-ru.png)
- [Processing DE](stage-02-processing-de.png)
- [Processing RU](stage-02-processing-ru.png)
- [Draft RU](stage-02-draft-ru.png)
- [Error DE](stage-02-error-de.png)

## 11. Ограничения и риски

Safari/WebKit, VoiceOver, browser zoom 200%, физический printer, реальные сотрудники/конкуренция, backup restore, packaging/signing/.app — NOT VERIFIED/NOT IMPLEMENTED. Авторизация, бизнес-схема и реальные операции отсутствуют. Настоящие персональные данные запрещены. DEMO-черновик пропадает при reload; это прямо сообщено в UI. Налоговые правила и production storage не менялись. SSD не переносился; публичный сайт и клиентский портал остаются отдельными продуктами.

## 12. Запуск и состояние процессов

В `01-Application/` выбрать Node 24.19.0 через существующий fnm и выполнить `npm run dev` либо `npm run start` для подготовленной сборки. README содержит инструкцию. Адрес только на этом Mac: http://127.0.0.1:4317/operations.

Для owner review оставлен один preview-процесс на 127.0.0.1:4317. Тестовые 4318/4319 освобождены; проверочные dev/start завершены. Это не автозапуск и не standalone `.app`.

## 13. Следующий шаг

Owner review работающего интерфейса, терминов, плотности и маршрутов. Затем отдельное задание на следующий этап с утверждёнными бизнес-правилами и производственными gates. В рамках текущей работы не начинать backend заказов, почту, счета, .app или SSD migration.

## 14. Файлы и Git

Исходный Git root сохранён; чужие изменения не обнаружены на старте. Используется один локальный commit этапа; remote/push/publication отсутствуют. SQLite и клиентские каталоги не входят в Git. SHA локального commit доступен через журнал Git, без self-referential записи hash в самом commit.

Изменённые ранее отслеживаемые файлы:

- `01-Application/src/app/globals.css`
- `01-Application/src/app/layout.tsx`
- `01-Application/src/app/page.tsx`
- `01-Application/src/components/application-message.tsx`
- `01-Application/src/components/application-shell.tsx`
- `01-Application/src/components/foundation-screen.tsx`
- `01-Application/src/localization/dictionaries/german.ts`
- `01-Application/src/localization/dictionaries/russian.ts`
- `01-Application/tests/browser/foundation.spec.ts`
- `03-Documentation/00-Project-Management/DECISION_LOG.md`
- `03-Documentation/03-Design-System/OPERATIONAL_UX_ARCHITECTURE.md`
- `03-Documentation/03-Design-System/WORKSPACE_NAVIGATION.md`
- `AGENTS.md`
- `PROJECT_STATUS.md`
- `README.md`

Новые файлы:

- `01-Application/src/app/[workspace]/[record]/page.tsx`
- `01-Application/src/app/[workspace]/page.tsx`
- `01-Application/src/components/language-switcher.tsx`
- `01-Application/src/components/ui/controls.tsx`
- `01-Application/src/workspaces/customer-workspace.tsx`
- `01-Application/src/workspaces/demo-source.ts`
- `01-Application/src/workspaces/order-presentations.tsx`
- `01-Application/src/workspaces/workspace-model.ts`
- `01-Application/src/workspaces/workspace-provider.tsx`
- `01-Application/src/workspaces/workspace-screen.tsx`
- `01-Application/tests/browser/workspace.spec.ts`
- `01-Application/tests/unit/ui-boundaries.test.ts`
- `01-Application/tests/unit/workspaces.test.ts`
- `03-Documentation/02-Business-Workflows/INVOICING_AND_COMMUNICATION_SCOPE.md`
- `03-Documentation/03-Design-System/STUDIO_OS_UI_IMPLEMENTATION.md`
- `05-Test-Reports/STAGE_02_BASELINE.json`
- `05-Test-Reports/STAGE_02_CHECK_RESULTS.json`
- `05-Test-Reports/STAGE_02_VERIFY_OUTPUT.txt`
- `05-Test-Reports/stage-02-desktop-de.png`
- `05-Test-Reports/stage-02-desktop-ru.png`
- `05-Test-Reports/stage-02-draft-ru.png`
- `05-Test-Reports/stage-02-error-de.png`
- `05-Test-Reports/stage-02-mobile-de.png`
- `05-Test-Reports/stage-02-mobile-ru.png`
- `05-Test-Reports/stage-02-processing-de.png`
- `05-Test-Reports/stage-02-processing-ru.png`
- `05-Test-Reports/STAGE_02_PREVIEW_SERVER.txt`
- `05-Test-Reports/STAGE_02_UI_FOUNDATION_REPORT.md`

**STAGE 02 — READY FOR OWNER REVIEW**
