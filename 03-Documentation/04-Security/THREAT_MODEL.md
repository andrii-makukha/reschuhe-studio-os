# Предварительная модель угроз

## Реализация Stage03 — 04.11.2026

Реализован ограниченный слой защиты staff-доступа: exact Host/Origin, CSRF, Secure/HttpOnly/Strict loopback cookie, серверные роли и отзыв sessions, Argon2id/rate limits, private dataset guards, transactional migration и verified same-Mac SQLite backup. Это не закрытие всех угроз таблицы. Desktop capability, production-хранилище, шифрование приложения/внешней копии, восстановление после потери Mac и защита будущих медиа остаются вне реализации; реальные данные не разрешены.

[Полное руководство по доступу сотрудников](EMPLOYEE_ACCESS_IMPLEMENTATION.md). Итоговые проверки и факт настройки рабочего набора фиксируются отдельно; этот раздел не объявляет production readiness.


Историческая модель STAGE01 · 15.10.2026 · **PROPOSED — для проверки владельцем**. Текущий реализованный staff-слой ограничен разделом Stage03 выше; вся модель не объявляется выполненной.

## 1. Активы, противники и границы

Защищаем клиентские/контактные данные, условия B2B, цены и финансовые записи, авторство сотрудников, фотографии, оригиналы документов, доступность текущей работы и ключи восстановления. Потеря доступности может остановить прием/выдачу; нарушение количества или истории может приписать работу/выдачу не тому человеку. Плановые 800 пар/месяц — бизнес-допущение, не измеренная нагрузка или гарантия скорости.

Противники: посторонний у рабочего места; сотрудник без нужного разрешения; сотрудник со злоупотреблением действующим доступом; вредоносный сайт/локальный процесс; поставленная зависимость; ошибка оператора, обновления или оборудования. OS administrator и malware с правами рабочего Mac-пользователя имеют возможности, превышающие прикладной RBAC. Модель не обещает им непреодолимую защиту.

```mermaid
flowchart TB
  person["Employee at studio Mac"] --> shell["Signed desktop shell"]
  shell --> capability["Exact origin and per-process capability"]
  capability --> auth["Employee session, role and object permission"]
  auth --> commands["Validated idempotent domain commands"]
  commands --> sqlite["SQLite transactions and audit events"]
  commands --> files["Private immutable media and documents"]
  sqlite --> backup["Verified encrypted backup"]
  files --> backup
  hostile["Foreign site or local process"] --> denied["No trusted capability: deny"]
  insider["Authorized insider"] --> auth
  osAdmin["OS admin or same-user malware"] --> residual["Residual risk: filesystem and memory access"]
```

Границы: renderer/main/privileged IPC; main/Node child; HTTP/session/domain service; DB/files; local root/external backup; development/production; будущая локальная система/отдельный клиентский портал. E-Kasse независима. Облачного API, прямого доступа клиента к SQLite и внешней аналитики не проектируется в текущую реализацию.

## 2. Риски и проверяемая защита

Приоритет — предварительная инженерная оценка до эксплуатации. `Высокий` требует закрытия приемкой перед настоящими данными; остаточный риск владелец оценивает после проверки.

| ID / риск | Приоритет | Предложенная мера | Критерий будущей приемки / остаточная граница |
| --- | --- | --- | --- |
| T01 Кража Mac | Высокий | FileVault, screen lock, отдельный recovery key, зашифрованная внешняя копия | Проверены состояние FileVault и восстановление на другом Mac; разблокированную сессию FileVault не защищает. |
| T02 Посторонний у открытого окна | Высокий | Idle lock приложения и macOS, индивидуальный вход, повторная аутентификация на export/restore | После lock прямой запрос отвергнут; переключение сотрудника не показывает предыдущие данные. |
| T03 Неактивный/чужой сотрудник | Высокий | Серверная session + permission на объект; revoke при deactivate | Старый cookie немедленно перестает работать; история автора остается. |
| T04 Злоупотребление правами | Высокий | Минимизация полей по роли, ограничение export/price/merge/override, причина и аудит | Processing не получает финансовый payload; override виден руководству; разрешенный экспорт остается переносимым владельцем файла. |
| T05 SQLite corruption / неверная запись | Высокий | FK/CHECK/transactions, короткие записи, one-writer, online backup, диагностика | Fault injection не создает half-order; corrupt DB открывает recovery screen, не новую пустую DB. Ремонт не гарантирован. |
| T06 Потеря фотографий / рассогласование DB | Высокий | Immutable files, FileJob, hash, reconciliation, полный backup manifest | Crash между rename/commit восстанавливается без дубля; missing ready-файл явно блокирован. |
| T07 Ошибочное удаление | Высокий | Архивация/отмена вместо hard delete, scoped deletion job, hold, подтверждение | Нельзя каскадно удалить принятую историю; штатное удаление документировано; copy/backup не равны undo любой операции. |
| T08 Вредоносный файл / decompression bomb | Высокий | Allowlist форматов, сигнатура+декодирование, bytes/pixels/time/memory budget, worker | MIME mismatch, oversized image и активный формат отклонены без падения backend. |
| T09 Path traversal | Высокий | Внешний запрос содержит file ID, сервер генерирует relative path и проверяет root | `../`, абсолютный путь, encoded separator и NUL не читают файл вне root. |
| T10 Symlink / hardlink / race | Высокий | Частные 0700/0600, проверка компонентов и открытого дескриптора, exclusive-create, no overwrite | Symlink в компоненте, hardlink и подмена объекта отклонены; процесс того же OS user остается риском. |
| T11 Уязвимая зависимость | Высокий | Lockfile, trusted origin, advisory review, воспроизводимый signed build, список лицензий | Неподтвержденный пакет не добавляется; известные существенные advisories оценены, regressive update можно откатить по плану. |
| T12 Утечка логов / crash report | Высокий | Allowlist событий, redaction, нет request body/headers/cookie/paths/PII, локальное хранение | Синтетические секреты и адреса не появляются в логах; upload crash dumps выключен по умолчанию. |
| T13 Утечка backup / ключа | Высокий | Authenticated encryption, recovery key отдельно, ограниченный доступ и ротация носителей | Украденный носитель без ключа не раскрывает manifest/данные; потеря ключа проверена как невосстановимость, есть независимый recovery. |
| T14 Случайная cloud sync | Высокий | Production root вне Desktop/Documents; явная проверка iCloud/сторонних клиентов | Проверен фактический путь и настройки; Application Support само по себе не доказывает отсутствие синхронизации. Никаких автоизменений Mac. |
| T15 Неверное обновление / миграция | Высокий | Signature/notarization, совместимость schema, backup + staging migration, stop on error | Новое приложение не кладет demo DB поверх production; старая версия не пишет несовместимую schema; rollback без потери новых данных не обещан. |
| T16 Локальный HTTP: CSRF / DNS rebinding / port hijack | Высокий | Exact Host/Origin, process capability, employee session, CSRF, bounded parser | Чужой сайт, браузер/процесс без capability, другой port и подставной readiness отвергнуты; local malware с памятью процесса остается риском. |
| T17 IPC / renderer XSS | Высокий | Sandbox/context isolation, Node off, узкий preload, sender check, external nav deny | Renderer не может читать arbitrary path/SQL/execute shell; foreign frame IPC отвергнут. XSS все еще способен злоупотребить разрешенными UI-действиями, поэтому нужна CSP/экранирование. |
| T18 Будущая внешняя интеграция | Высокий | Отдельная approved projection allowlist, независимая auth, отзыв/аудит | Внутренние заметки/сотрудники/финансы не включены в клиентский паспорт; SQLite и файловый root не выставлены наружу. |
| T19 Два сотрудника / двойной клик | Высокий | DB CAS, unique active assignment, idempotency key+payload hash | Одну leaf партию не захватывают два исполнителя; повтор принятия возвращает тот же order number. |
| T20 Поврежденный/отключенный внешний диск, ransomware | Высокий | Проверка чтения, отключаемая ротация двух носителей, отдельная копия вне помещения | Последняя единственная копия не перезаписывается; тест восстановления проводится с независимой копии. Постоянно подключенный диск тоже может быть уничтожен malware. |
| T21 Подмена финансовой/исторической истины | Высокий | Snapshot/revision, reversal вместо edit, invoice/order/payment различны, внешняя ссылка | Изменение каталога не меняет старые услуги; внутренняя отметка не получает фискальный статус; одна оплата не суммируется дважды. |
| T22 DoS / переполнение / зависший worker | Средний–высокий | Ограничения команд/очередей, timeout/cancel, свободное место, bounded retries, supervision | Большой импорт не блокирует закрытие навсегда; pending виден; нет бесконечного silent restart. |

## 3. Классификация требований

- **Закон:** минимизация, цели/основания, исправление/удаление в применимых пределах, меры по риску и способность восстанавливать доступность; конкретика — в [проверке первичных правовых источников](PRIMARY_SOURCES_AND_LEGAL_REVIEW.md). FileVault, Argon2id и четырехчасовой RPO не названы единственным законным способом.
- **Инженерное предложение:** перечисленные isolation/session/FileJob/backup протоколы и тесты. Ни SQLite append-only, ни SHA-256 отдельно не доказывают юридическую неизменяемость.
- **Бизнес-требование владельца:** локальная самостоятельная `.app`, DE/RU, E-Kasse отдельно, стабильная история клиентов/пар/заказов, отсутствие Terminal в ежедневной работе.
- **Экспертная проверка:** налоговая классификация, документы/retention, реальный рабочий Mac/права пользователей, пригодность шифрования, инцидент-процедура и достаточность мер для фактического риска.

## 4. Приемка безопасности и открытые риски

До настоящих данных требуются реализованные и проверенные auth/RBAC, безопасный desktop bootstrap, media validation, backup encryption+restore, migration guards, журнал и политика данных; результат проверки каждой угрозы записывается отдельно. Результаты изолированных STAGE 01 экспериментов подтверждают лишь соответствующие механизмы на синтетике, не эти end-to-end контракты.

Не подтверждены: фактическая синхронизация будущего production root; выбранные владельцем роли/QC; production encryption choice; key recovery; реальные сроки восстановления и емкость; готовность подписанного installer и реального offline запуска `.app`. Остаточные риски кражи открытой сессии, вредоносного OS-процесса и злоупотребления законным экспортом нельзя убрать косметикой UI.

[Краткая архитектура](../00-Project-Management/ARCHITECTURE_SUMMARY_RU.md) · [доступ](ACCESS_CONTROL_ARCHITECTURE.md) · [данные](DATA_PROTECTION_ARCHITECTURE.md) · [восстановление](BACKUP_RECOVERY_ARCHITECTURE.md)
