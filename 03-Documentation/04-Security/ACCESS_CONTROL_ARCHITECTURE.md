# Архитектура доступа сотрудников

> Фактическая customer-матрица Stage04 добавлена в конце. Предлагаемые desktop/финансовые полномочия Stage01 ниже не становятся реализованными из-за наличия ролевого имени.

## Реализация Stage03 — 04.11.2026

Реализованы персональные сотрудники, native Argon2id, серверные sessions, Admin/Management/Reception/ProcessingEmployee, route/HTTP permissions, reauth, version/command guards и технический журнал. Фактические development defaults: пароль15–128 code points, idle15минут, absolute8часов, reauth5минут; это OWNER REVIEW. Первый Admin не предустановлен: EXPECTS LOCAL SETUP. Дальнейшие предложения о бизнес-объектах, QC, экспортах и desktop capability остаются PROPOSED.

[Полное руководство по доступу сотрудников](EMPLOYEE_ACCESS_IMPLEMENTATION.md). Итоговые проверки и факт настройки рабочего набора фиксируются отдельно; этот раздел не объявляет production readiness.


Исторический проект STAGE01 · 15.10.2026 · **PROPOSED — бизнес/desktop-политики для проверки владельцем**. Реализованное staff-подмножество описано в актуальном разделе выше. На STAGE 00 авторизации сотрудников нет и реальные данные не допускаются.

## 1. Учетная запись и сессия

Employee — постоянный участник истории; employee account дает вход, role — разрешения. CustomerAccount не используется для входа сотрудников. У каждого человека свой логин, без общих «Reception» паролей. Первого Admin создает контролируемый локальный onboarding владельца при отсутствии уже созданного администратора; никакого заводского пароля, скрытого master login или публичной регистрации. Повтор onboarding при существующей DB запрещен.

Пароль хранится как Argon2id hash с уникальной солью и версией параметров. Стартовый минимум `m=19 MiB, t=2, p=1` взят из [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), проверено 15.10.2026; затраты повышаются после измерений на целевом Mac. Не применять SHA-256 как password hash. Это исходный ориентир Stage01; фактический Stage03 использует native argon2@0.45.2, m65536/t3/p1, см. руководство реализации. Ограничить параллельные хеширования и попытки входа, нарастающую задержку сочетать с доступным восстановлением владельцем. Не вводить вечную блокировку, которую другой сотрудник может вызвать для отказа в работе. Сообщение входа не раскрывает, существует ли логин.

Исторические продуктовые предложения Stage01, не текущие технические значения Stage03: минимум 12 символов, разрешены длинные фразы/Unicode, максимум не менее 128 символов без молчаливого усечения; idle lock через 10 минут, абсолютная сессия до 12 часов. Владелец проверяет удобство и риск. Новый случайный 256-bit session token выдается после входа/повышения прав; в DB хранится hash, employee_id, session_epoch, expiry и last_seen. Ротация, отзыв, logout и блокировка — серверные. Смена пароля, роли, деактивация, восстановление backup и смена backend process epoch отзывают сессии. Удаление записи сотрудника с историей запрещено; деактивация сохраняет авторство и создает задачу переназначения незавершенной работы.

Фактические cookie Stage03: `HttpOnly; Secure; SameSite=Strict; Path=/`, без Domain. Secure roundtrip на HTTP127.0.0.1 проверен в Chromium/WebKit отдельным loopback-экспериментом; это не ручная проверка Safari и не политика LAN/.app. Cookie не изолируются портом. Секреты/сессии не помещаются в URL, localStorage, renderer JavaScript, console или crash report. [Точный контракт и ограничения](EMPLOYEE_ACCESS_IMPLEMENTATION.md#9-host-origin-csrf-и-cookie).

## 2. Два независимых рубежа desktop-доступа

1. **Право экземпляра приложения.** Main создает случайную process capability для каждого запуска и передает backend по наследуемому приватному IPC/pipe. Capability не передается в env, argv, URL или renderer. Main добавляет заголовок только запросам разрешенного webContents к точному origin запущенного child backend; редиректы на иной origin его не получают. Backend проверяет capability на всех HTTP-запросах, включая login, HTML, assets, чтение медиа и будущие WebSocket handshake. Readiness подтверждается приватным каналом с идентичностью своего child, а не ответом неизвестного процесса на свободном порту. Capability не заменяет employee authentication.
2. **Право сотрудника.** После bootstrap каждый серверный бизнес-метод и file response проверяет активную session, текущую role/capability и разрешенный объект/действие. Frontend только объясняет доступность действий. Запрет обязан работать при прямом повторе HTTP-команды или подмене ID.

Host принимается только как точный `127.0.0.1:<bound-port>`; Origin при мутациях обязан совпадать целиком, включая scheme/port. Requests без Origin для бизнес-мутаций отклоняются; разрешение отсутствующего Origin для начальной навигации не разрешает изменение. Проверка Fetch Metadata дополняет, но не заменяет этот контракт. CORS не открывается. GET/HEAD не меняют бизнес-данные; ограничены методы, body, headers, время и rate. Привилегированные CSRF tokens привязаны к session, проверяются на изменениях вместе с Origin и capability; `SameSite` не единственная мера. Основание принципов: [OWASP CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html), проверено 15.10.2026.

IPC принимает только перечисленные действия, структурно проверенные аргументы и sender frame/webContents точного trusted origin. Нет `runCommand`, произвольного file path, shell, SQL или универсального IPC proxy. `contextIsolation=true`, `sandbox=true`, `nodeIntegration=false`; preload дает узкий контракт диалога/печати/состояния. Новые окна/внешняя навигация запрещены по умолчанию; внешние ссылки только allowlist + отдельное действие main. Не помещать remote web content в доверенный renderer. Эти принципы согласуются с [Electron Security](https://www.electronjs.org/docs/latest/tutorial/security), проверено 15.10.2026; конкретный desktop contract раскрыт в [архитектуре .app](../01-System-Architecture/MACOS_DESKTOP_APPLICATION_ARCHITECTURE.md).

При рестарте backend старая capability и employee sessions недействительны; shell возвращает безопасный экран входа. Обычный браузер или чужой локальный процесс без process capability не получает даже клиентские файлы. Вредоносный процесс того же OS-пользователя может читать память/файлы и не считается полностью остановленным этими мерами.

## 3. Предлагаемая матрица ролей

`Да` — разрешение в обозначенной области; `Нет` — отказ по умолчанию. Admin — техническая роль; финансовые/коммерческие права требует явного совмещения Management, а не автоматического доступа ко всему. Разрешения проверяются на сервере по именам capabilities.

| Действие | Admin | Management | Reception | Processing |
| --- | --- | --- | --- | --- |
| Сотрудники, роли, reset/revoke | Да, с повторной аутентификацией | Нет | Нет | Нет |
| Настройки инфраструктуры / backup / restore | Да; restore отдельное подтверждение | Просмотр результата | Нет | Нет |
| Карточки клиентов, контактные данные | При совмещении роли | Да | Да, для приема | Только минимальный идентификатор рабочего задания |
| Создать/принять заказ, обычные сроки | При совмещении | Да | Да в утвержденных правилах | Нет |
| Изменить принятую цену/скидку/договор | При совмещении | Да, причина + revision | Нет; запрос руководству | Нет |
| Изменить каталог/прайс | При совмещении | Да, новая версия | Только чтение применяемой цены | Нет |
| Взять свою операцию, добавить рабочее фото | При совмещении | Да | Только приемные фото | Да, разрешенные операции/партии |
| Переназначить чужую работу / override | При совмещении | Да, причина и конфликт version | Нет | Нет |
| QC и rework | При совмещении | Да | Нет | Только при отдельном QC permission |
| Частичная/полная выдача | При совмещении | Да | Да, готовые количества | Нет |
| Внутренние рабочие заметки | Только нужные техподдержке без содержимого по умолчанию | Да | Разрешенные по workflow | Только производственные заметки своего задания |
| Запись оплаты / внешней ссылки | При совмещении | Да | Да, без изменения прошлой записи | Нет |
| Сторнирование / сверка / финансовый экспорт | При совмещении | Да, повторная аутентификация | Нет | Нет |
| Операционные документы / печать | При совмещении | Да | По заказу | Только рабочий протокол разрешенной области |
| Выпуск счета/коррекция счета | При совмещении | Отдельное будущие право после проверки модуля | Нет | Нет |
| Массовый экспорт / merge / удаление | При совмещении | Отдельное подтверждение, причина, аудит | Нет | Нет |
| Просмотр audit | Технические события | Бизнес/коммерческие события | Свои операции по заказу | Свои назначения |

Владелец должен подтвердить, нужен ли отдельный контролер QC. Предложение: исполнитель не завершает собственный финальный QC без явно разрешенного override руководителя. При малом штате override допустим только как заметный записанный факт; нельзя выдумывать второго сотрудника. Финансовые суммы не выдаются Processing в API «на всякий случай», даже если колонка скрыта.

## 4. Конкуренция и журнал

Право «Взять в работу» не резервирует предмет на UI. Сервер в короткой транзакции выполняет проверку активного сотрудника, допустимого шага WorkLot и compare-and-swap version, создает одно активное назначение для операции. Если двое претендуют одновременно, один commit, второй видит конфликт и актуального ответственного. Группа сначала разбивается на однородные leaf WorkLot при разделении количества; два назначения не учитывают одни и те же пары. Двойной клик использует idempotency key и не создает дубли операций/платежей.

Audit event содержит UUID, UTC timestamp, actor_employee_id либо системный actor с причиной, session/process reference без токена, action, entity/id, correlation/idempotency ID, значимые измененные поля/ссылку на revision, reason, result. Business events пишутся в одной транзакции с изменением; не складывать все тело запроса, пароль, cookie, фото или адрес в журнал. Неудачи входа/доступа записываются отдельно с ограничением объема. Журнал append-only на уровне приложения, но OS admin/человек с доступом к файлам может его изменить: это не tamper-proof архив.

## 5. Приемка будущей реализации

Для каждой строки матрицы — allow/deny проверка прямого серверного запроса; дополнительно inactive session, старая роль в открытом UI, чужой item ID, price field mass assignment, CSRF/foreign Origin/missing Origin, cookie на другом loopback-порту, отсутствие capability на assets, IPC sender spoofing, внешняя навигация и restart. Reset пароля не раскрывает прежний hash и не создает необратимую потерю доступа единственного Admin. Все перечисленное в STAGE 01 — контракт, не реализованная защита.

[Краткая архитектура](../00-Project-Management/ARCHITECTURE_SUMMARY_RU.md) · [модель угроз](THREAT_MODEL.md) · [защита данных](DATA_PROTECTION_ARCHITECTURE.md)

## Stage04 — текущие customer permissions (04.11.2026)

К каталогу Stage03 добавлены ровно восемь business permissions: `customers:read/create/update/archive` и `organizations:read/create/update/archive`. Management получает все8; Reception получает read/create/update обоих видов, без archive/restore. Admin без совмещения и ProcessingEmployee не получают общего клиентского справочника. Роли складываются; политика DEVELOPMENT DEFAULT / OWNER REVIEW. Доверенный Admin по-прежнему способен явно назначать роли: это не жесткое разделение обязанностей.

Customer workspace/menu permission не заменяет business permission. Search, duplicates, history, scoped child lookup и записи проверяются сервисом; наличие чужого/несуществующего child ID в указанной организации не предоставляет доступ. Contacts/units используют соответствующие organizations permissions. Actor берется из сессии, неизвестные authority fields не принимаются.

Общий `authorizeInTransaction` повторно использует прежний staff requireContext на том же SQLite connection. Он требует активную transaction; customer write берет BEGIN IMMEDIATE. Поэтому отзыв роли/сессии не обходится отдельной ранней проверкой UI. Replay проверяет актуальные права и scoped ownership до CAS/archived preconditions, сохраняя первоначальную квитанцию успешной команды.

Все19 customer operations — POST, включая search, с прежними точными Host/Origin/CSRF, bounded JSON и private no-store. Query PII не помещается в URL/history. Успех возвращает только safe DTO; ошибки — коды без SQL/path/exception. Search keys, ledger payload digest, credentials и session token в customer DTO не включаются.

Staff management и last-admin guard сохранены. Primary/department label не являются полномочиями получить вещи или финансовые сведения; ContactAuthorization и ограниченный customer access через назначенную обработку остаются отдельными этапами. [Точный контракт](../02-Business-Workflows/CUSTOMER_MANAGEMENT_IMPLEMENTATION.md).

## Stage06 — конкретные коммерческие permissions (05.11.2026)

Management: `catalog:read/manage`, `pricing:read/write/override/accept`. Reception: `catalog:read`, `pricing:read/write/accept`, без catalog history/manage/override. Admin-only и ProcessingEmployee не читают общие цены/каталог/проекты; роль может быть явно совмещена. Управление staff остается прежним. Это DEVELOPMENT DEFAULT / OWNER REVIEW.

Reception не может редактировать, удалить или refresh назначенную Management manual/free строку; читает ее защищенно, может добавить другие каталожные услуги, review и принять неизмененные полные/актуальные условия. Прямой HTTP/service обход, foreign nestedIDs, поиск/history и replay требуют свежих concrete permissions на том же соединении. Pricing receipt хранит исходное required_permission, поэтому поздняя смена источника/удаление строки не ослабляют replay override.

18POSToperations используют существующий exactHost/Origin/CSRF/no-store/16KiB/allowlists, UUID/bounds и SQL parameters. Публичного endpoint нет. Actor-context RAM и private DOM сбрасываются сразу при logout/revoke/switch/expiry/подтвержденном storage/schema/permission failure. Непрозрачный отказ при чтении бизнес-данных или проверке access session скрывает DOM до validated same-context session, сохраняя RAM. Непрозрачный отказ записи/некорректная квитанция оставляет unknown с видимым exact retry и неизменным commandId/body, сам по себе не блокируя весь интерфейс. Offline logout отзывает исходную server session после восстановления; matching вкладки обмениваются только context-bound intent без CSRF/PII, другой actor не затрагивается.

Ни Accepted, ни факт сотрудника не являются customer signature/проверкой полномочий/юридическим заключением. [Полная текущая матрица и границы](../02-Business-Workflows/SERVICES_PRICING_IMPLEMENTATION.md); доказательства финального gate — отдельно.
