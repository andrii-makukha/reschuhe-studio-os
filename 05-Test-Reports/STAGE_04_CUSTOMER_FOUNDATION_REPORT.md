# STAGE04 — Persistent Customer Workspace и Motion Foundation

Дата: 04.11.2026, Europe/Berlin. Статус: **STAGE 04 — READY FOR OWNER REVIEW**. Итоговый полный verify-03 завершился с exit0.

## Объем и фактическая реализация

Stage04 реализует локальный путь staff login → серверный поиск → B2C/B2B create → SQLite commit → карточка → edit → reload/restart. Контакты и небольшая иерархия подразделений находятся внутри организации. Номер постоянный, UUID отдельно; клиенты не получают демонстрационную историю заказов.

Новый код: `01-Application/src/customer-workspace/`, `src/server/customer-workspace/`, `src/server/customer-workspace-http/`, `src/app/api/customer-workspace/[operation]/route.ts`, `src/motion/`. Общий staff guard проверяет действующую сессию и конкретное permission в той же SQLite-транзакции, включая replay и ownership дочерних ID. UI не считается источником полномочий.

Поля, permissions и инженерные пределы подробно описаны в [CUSTOMER_MANAGEMENT_IMPLEMENTATION](../03-Documentation/02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md). Три слоя motion tokens и правила приватности — в [MOTION_FOUNDATION](../03-Documentation/03-Design-System/MOTION_FOUNDATION.md). README и PROJECT_STATUS отражают актуальное состояние, единый DECISION_LOG содержит ADR037–039.

## Миграция существующего набора

- До работы: HEAD452eed3, чистое дерево, schema1, bootstrap1, employee1, credential1, session1, securityevent2. Учетная запись владельца уже существовала; пароль не запрашивался и не генерировался. [Baseline](STAGE_04_BASELINE.json).
- Сначала пройдены isolated native populated-v1 upgrade/restore/rollback проверки. Создан online SQLite backup действующего v1 preview, snapshot восстановлен отдельно, integrity/FK/schema проверены. [Online evidence](STAGE_04_ONLINE_BACKUP.json).
- По command/cwd/parent проверен только наш preview wrapper93688 и child93691; он остановлен. Второй backup/restore сделан до explicit migration. `.next` не пересобирался под работающим старым preview.
- Migration1 SQL/checksum неизменны. Migration2 контролируемо заменяет только metadata singleton с прежним CHECK(schema_version=1), сохраняет его остальные поля и добавляет8customer tables. Все8staff-table counts/row digests, dataset/bootstrap/createdAt, marker bytes и ledger1 сохранены. Schema2, integrityok, FK0. [Upgrade proof](STAGE_04_UPGRADE.json).
- Повтор миграции и фактическая `npm run customers:upgrade` вернули `existing`; backup/restore и сохранение staff снова подтверждены. Bootstrap1/owner1, customers0. Основной набор не засевался тестами.
- Ожидаемо изменились SQLite schema/ledger/user_version и созданные приватные backup/manifest в ignored `02-Studio-Data/Backups`. Клиентские папки/файлы не создавались. WAL/SHM могут меняться как координация SQLite; доказательство сохранения сотрудников основано на строках, а не на равенстве всего файла после миграции.

Это backup на том же Mac, а не независимое производственное резервирование. Исторические Stage03 screenshots/reports сохранены; повторные снимки имеют отдельный Stage04 prefix.

## Матрица приемки

| № PROMPT005 | Требование и доказательство | Итог |
| --- | --- | --- |
| 1 | Frozen schema1 с реальным Argon2 owner/roles/locale/session/history →2; unbootstrapped вариант и repeat; main row-digest preservation | PASS native + actual main upgrade |
| 2 | Active-WAL online backup → isolated restore, integrity/FK/schema; реальный SQLITE_FULL после начала rebuild с полным rollback | PASS native + actual main online backup |
| 3 | Раздельные постоянные K/ORG/UUID, межпроцессная конкуренция, одинаковая команда один раз | PASS native + actual HTTP |
| 4 | Changed payload/revoked-access replay, TEMP writer fault rollback, no half-card/audit | PASS native + actual HTTP |
| 5 | Reload и actual owned stop/start: B2C edit/B2B/contact/unit/number/history, старая сессия401 и fresh RU login | PASS actual HTTP + Chromium/WebKit |
| 6 | Duplicate candidates, existing без создания, conscious separate; совпавшие имя/контакты не UNIQUE | PASS native + оба браузера |
| 7 | DE/RU/Unicode/display, server pagination/sort, latest search wins, Back context; offsetcap+10002units | PASS native + оба браузера |
| 8 | Чужой contact/parent/unit ID, self/cycle, реальные конкурирующие reparent processes | PASS native + actual HTTP |
| 9 | Aggregate+child CAS, archive/restore с прежними номерами/связями; existing и новый child conflict recovery | PASS native + оба браузера |
| 10 | Management/Reception/Admin-only/Processing direct requests; Reception noarchive, staff settings сохранены | PASS native + HTTP + оба браузера |
| 11 | No/expired/revoked/deactivated session, CSRF/Host/Origin, пароль/роль/last-admin регрессия | PASS native + HTTP + оба браузера |
| 12 | Доставка первого ответа прервана ПОСЛЕ реального commit; unknown UI, immutable exact retry, одна запись | PASS actual HTTP/browser в обоих движках |
| 13 | Persistent default vs opt-in DEMO; нет DEMO-заказов на realUUID; business-table digest и файлы неизменны | PASS оба браузера |
| 14 | DE/RU сохраняет ввод; logout/multi-tab/switch/late response очищают контекст; dirty Back/reload | PASS оба браузера |
| 15 | Missing/corrupt/unknown DB не заменяется; no import/build/GET migration/seed; runtime сохраняет main bytes/mtime | PASS native + полный lifecycle |
| 16 | Literal parameterized SQL, persisted HTML-as-text, safe DTO/errors, no PII browser storage; Git/ignore checks | PASS native + оба браузера + final hygiene |

## Проверки и примененные подмены

**PASS: один полный `RS_BROWSER_RUN=verify-03 fnm exec --using=24.19.0 npm run verify`, exit0.** Typecheck, ESLint, **189/189 unit /14files**, workspace/ignore/secret-pattern/no remote, production build, **132/132 browser /66Chromium+66WebKit**, dev/start/stop lifecycle, Secure cookies и actual access/customer restart/missing/corrupt проверки.

Из132browser —82прежних защитных сценария и50новых (8HTTP+17UI на каждый движок). Все6suite runs имеют unexpected0/flaky0/skipped0. [Обезличенный результат](STAGE_04_VERIFICATION.json), [отпечаток131исходного файла](STAGE_04_SOURCE_SNAPSHOT.json). После gate этот source hash повторно совпал. Сгенерированные Next cache/type files, данные, screenshots и документы не входят в source fingerprint.

`npm audit --audit-level=low --json`:0 известных advisories. Новых runtime/design/motion dependencies0; lockfile без изменений. Это не полный независимый security audit и не утверждение об отсутствии всех уязвимостей.

Основная база после полного verify: schema2/18tables/SQLite3.53.4, owner1/bootstrap1/customer0, integrityok/FK0. Все8staff-table row digests и metadata совпадают с checkpoint сразу после migration. Runtime lifecycle отдельно подтвердил неизменность bytes/mtime main и непустого WAL; SHM/пустой WAL рассматриваются как transient coordination.

- Основные service/storage тесты используют native better-sqlite3, реальные временные файлы, процессы и Argon2. Main fixture не используется.
- Контролируемый отказ audit/command использует TEMP trigger на уже проверенном native writer. Постоянный synthetic trigger не добавляется в каноническую схему и guard не отключается.
- Нехватка места проверяется настоящим SQLite page limit/SQLITE_FULL, а не выброшенным вместо SQL исключением.
- Потерянный ответ: browser route.fetch выполняет реальный POST и commit; только доставка первого ответа прерывается. Повтор идет через настоящий API с тем же body/commandID.
- Motion unit tests используют узкую DOM/Animation double для lifetime; browser probe проверяет реальный WAAPI. Только probe отмены продлевает CSS duration до3000ms, чтобы наблюдать отмену; обычные production tokens остаются короткими.
- Chromium и Playwright WebKit автоматизированы, trace/storageState отключены. Actual App Router Back/Forward и контролируемые pagehide/pageshow revalidation events проверены; это не физическая приемка Safari BFCache. [Ограничения Playwright BFCache](https://github.com/microsoft/playwright/blob/main/docs/src/navigations.md#backforward-cache-bfcache). WebKit не является ручным Safari. CSS text200 и размеры viewport не объявляются реальным browser zoom или физической приемкой MacBook/VoiceOver.
- Разные test datasets для foundation/access/customers и браузеров сохраняют настоящие auth rate limits; лимиты не ослаблены ради тестов. Временные случайные passwords0600 удаляются с isolatedfixture и не включаются в screenshots/logs/отчет.

## Motion и понятность интерфейса

Фирменное движение основано на существующей палитре ReSchuhe и Onest: вертикальная направляющая, короткое появление новой рабочей области, сдержанная обратная связь controls и линия подтвержденного сохранения. Нет перелива текста/фона и блокирования действий до animationend. Reduced motion дает статический эквивалент и отменяет активное движение. Logout/switch/revoke/storage failure удаляют закрытый DOM немедленно; exit retention и ViewTransition snapshots не используются.

Форма находится внутри основной рабочей области, чтобы сотрудник мог пользоваться DE/RU, навигацией и выходом. Обязательное имя отделено от дополнительных сведений, контакты/подразделения не навязываются при первом сохранении. Dirty link navigation предупреждает; Back оставляет текущий RAM draft и предлагает возврат. Reload честно предупреждает о потере ввода.


## Предварительные прогоны и исправления

- Первый Chromium smoke22/23: созданные screenshots-smoke-01 сохранены. Probe через automation page.reload+dialog.dismiss потерял ввод; browser-native location.reload+cancel1/1PASS, assertion сохранения ввода оставлена. Причина различия automation-команд не объявляется установленной. Raw selected JSON был заменен последующим диагностическим запуском до сохранения; первоначальный итог22/23 подтверждается terminal output, не выдуманным raw artifact.
- [Первый полный gate](STAGE_04_VERIFY_FIRST_ATTEMPT.json):189unit/127из130browser,3fail. Два новых child tests искали подпись замены полей вместо действующей подписи обновления parent; исправлен locator без удаления behavioral assertions. Быстрый WebKit search/sort один раз потерял query. Отдельный held-script probe подтвердил доступный SSR input до обработчиков; client-ready guard закрывает этот зазор. Точная связь с первоначальным transient не доказана. Новый regression проходит в обоих движках. Reload теперь обновляет также видимую карточку, canonical CAS сохраняет/не воскрешает draft.
- [Второй полный gate](STAGE_04_VERIFY_SECOND_ATTEMPT.json):189unit/131из132browser; все50новых customer cases PASS. Один WebKit pageerror относился к same-origin session fetch при быстрой замене документа. [Upstream issue43120](https://github.com/microsoft/playwright/issues/43120) описывает совпадающую классификацию cancellation как access-control; это аргумент для диагностики, а не доказанная точная причина нашего события. Broad offline/network gate теперь завершает client loading каждой страницы до следующего document replacement. **errors=[] и external=[] не отфильтрованы и не ослаблены**; отдельные late-response/privacy/rapid-query сценарии сохранены. Targeted network probe3/3PASS, затем весь verify-03PASS.
- Первая независимая приемка показала h2редактора передh1, обрезанные RU filters и три ненужные Page1 bars. Исправлены порядок, подписи/grid и одностраничная пагинация. Actual PNG verify-02 повторно просмотрены независимым reviewer: новых визуальных блокеров на1280px не найдено. Итоговые verify-03 используют тот же app code; changed только ожидание завершенной страницы в network test.
- Motion native cancellation отдельно проверена в живом браузере, без ожидания animationend. Expected aborted requests могут давать generic ECONNRESET в test-server stderr; клиентские payload/credentials туда не выводятся.

## Итоговые screenshots

Все данные синтетические. **52фактических PNG verify-03**, полный [реестр с размерами/SHA256](STAGE_04_SCREENSHOTS.json). Предварительные и исторические изображения не перезаписаны; run suffix отделяет прогоны.

| Состояние | Chromium | WebKit |
| --- | --- | --- |
| B2C карточка DE | [PNG](stage-04-b2c-card-de-chromium-verify-03.png) | [PNG](stage-04-b2c-card-de-webkit-verify-03.png) |
| B2C форма RU | [PNG](stage-04-b2c-form-ru-chromium-verify-03.png) | [PNG](stage-04-b2c-form-ru-webkit-verify-03.png) |
| B2B с подразделением DE | [PNG](stage-04-b2b-unit-de-chromium-verify-03.png) | [PNG](stage-04-b2b-unit-de-webkit-verify-03.png) |
| B2B с подразделением RU | [PNG](stage-04-b2b-unit-ru-chromium-verify-03.png) | [PNG](stage-04-b2b-unit-ru-webkit-verify-03.png) |
| Конфликт DE | [PNG](stage-04-version-conflict-de-chromium-verify-03.png) | [PNG](stage-04-version-conflict-de-webkit-verify-03.png) |
| Конфликт RU | [PNG](stage-04-version-conflict-ru-chromium-verify-03.png) | [PNG](stage-04-version-conflict-ru-webkit-verify-03.png) |
| Short window/CSS text200 RU | [PNG](stage-04-form-text200-short-ru-chromium-verify-03.png) | [PNG](stage-04-form-text200-short-ru-webkit-verify-03.png) |

## Ограничения и OWNER REVIEW

- Настоящие клиентские данные не разрешены. Нет application encryption, независимого production restore/recovery, multi-Mac, SSD и `.app`.
- Не реализованы заказы/услуги/цены/предметы/WorkLot/оплаты/счета/PDF/email/файловые операции/QR/портал/merge/import/export. Контакт не является employee account, Funktionsbezeichnung не дает полномочий на выдачу или финансы.
- OWNER REVIEW: полевая политика/обязательность,8permissions/role union, staff sessions/rate/retention,20/50 pages/offset10000,depth8,365d replay. Минимальные receipt tombstones не удаляются auth30d housekeeping; отдельная политика business retention еще не утверждена.
- Нет гарантии постоянного черновика: только RAM текущего actor/context. Неизвестный результат требует повторить прежнюю команду/проверить список до создания новой записи. Конфликт не затирает чужую версию.
- Визуальная приемка владельцем, ручной Safari/VoiceOver, реальный browser zoom и производственный security review отдельно от автоматизированных проверок.

## Вход владельца после проверки

Один проверенный preview работает на [127.0.0.1:4317/login](http://127.0.0.1:4317/login). Используется прежняя учетная запись владельца; после restart нужен обычный повторный вход. Bootstrap повторять не нужно. С DEMO off открыть Клиенты/Организации, найти или создать только вымышленный **TEST**-пример, сохранить, обновить страницу и проверить правку. Детали в [README](../README.md).

[Факт preview](STAGE_04_PREVIEW.json): wrapper8869/next8872, IPv4loopback, login/session200, setupRequiredfalse. В in-app browser открыт именно локальный экран входа, без ввода пароля.

Remote/push/publication нет. После итогового отчета Stage04 работа останавливается; следующий этап не начат.
