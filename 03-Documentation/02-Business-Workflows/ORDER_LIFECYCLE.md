# Жизненный цикл заказа и частичные количества

> Текущий Stage06: Draft → Registered сохраняет intake/RS/AS; Registered → Accepted фиксирует первый коммерческий снимок и внесенный сотрудником факт согласования. Производственные состояния/выдача/отмена ниже остаются проектом. [Stage05](ORDER_AND_ASSET_IMPLEMENTATION.md) · [Stage06](SERVICES_PRICING_IMPLEMENTATION.md).

Дата исходной полной модели:15.10.2026. **STAGE01 — PROPOSED / OWNER REVIEW.** Фактический ограниченный маршрут Stage05/06 описан отдельно; таблица будущих переходов не объявляет их реализацию.

## Оси состояния

Order.lifecycle отдельно от PaymentStatus и DueStatus. В рабочем представлении: Accepted total, Cancelled quantity, InProcessing, QC, Ready, HandedOver и OnHold/Rework quantities. Итог не определяется одной последней нажатой кнопкой.

| Этап | Вход и разрешенный переход |
| --- | --- |
| Draft | Сохраненный редактируемый черновик без окончательного номера; внутренняя регистрация |
| Registered | Внутренне зарегистрированный визит с RS/AS и неизменяемым приемным снимком; коммерческие условия еще не согласованы |
| Accepted | Есть номер, снимок условий и принятое количество; далее Scheduled/Processing либо обоснованная отмена |
| Scheduled | Назначены сроки/очередь, не означает начала физической работы |
| InProcessing | Есть начатые незавершенные операции; частичная обработка отражается количеством |
| QualityControl | Для партии выполнены согласованные операции и передача на QC |
| ReadyForPickup | Вся неотмененная невыданная часть прошла QC; выданная часть учитывается отдельно |
| HandedOver | Все неотмененное количество выдано; платежный долг не скрывается |
| OnHold | Операционная блокировка с причиной и return_state; есть scope order или WorkLot |
| ReworkRequired | QC отклонил результат; новая попытка, причина и ответственный без удаления старой |
| Cancelled | Весь объем отменен допустимым решением, номер сохраняется; частичная отмена — счетчик, не весь статус |

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Registered: Внутренняя регистрация
  Registered --> Accepted: Первый коммерческий снимок Stage06
  Accepted --> Scheduled: Планирование
  Accepted --> InProcessing: Начало
  Scheduled --> InProcessing: Начало
  InProcessing --> QualityControl: Операции завершены
  QualityControl --> ReadyForPickup: QC пройден
  QualityControl --> ReworkRequired: QC отклонен
  ReworkRequired --> InProcessing: Новая попытка
  InProcessing --> OnHold: Причина блокировки
  OnHold --> InProcessing: Возобновление
  ReadyForPickup --> HandedOver: Выдан весь остаток
  Accepted --> Cancelled: Отмена всего объема
  Scheduled --> Cancelled: Отмена всего объема
```

Диаграмма показывает основной маршрут партии. Guards для частичных количеств ниже имеют приоритет; OnHold можно применять до обработки/QC/выдачи с сохранением return_state, а не только к показанной стрелке. Отмена после начала работы требует Management и решения о выполненных услугах/возврате вещей/финансовой корректировке. HandedOver не возвращается в InProcessing: новое обращение или явно связанный rework-case с новым приемом, без переписывания выдачи.

## Агрегация

Для каждого OrderItem accepted_qty = сумма quantity активных листовых партий. Каждая листовая партия имеет один operational state. Cancelled партия остается в accepted_qty и отдельно в cancelled_qty. Handed_qty + outstanding_qty + cancelled_qty = accepted_qty. Партия с частичной выдачей сначала делится, чтобы выданная часть стала терминальной. Метки частичной готовности/выдачи вычисляются из количеств.

Порядок summary: Draft до внутренней регистрации; Registered после регистрации без коммерческого приема; Cancelled если все отменено; HandedOver если outstanding=0 и handed>0; ReadyForPickup если весь outstanding готов; иначе фактический наиболее ранний незавершенный основной этап с отдельными badges OnHold/Rework/частичная выдача. OnHold всего заказа — явная блокировка всех команд кроме разрешенных административных/документных действий. Суммарный статус не теряет данные отдельных партий.

22из30 готовы: WorkLot30 split22+8;22QCpassed→Ready,8Processing. Order summary InProcessing, ready22/30. Выдача10: ready22 split10+12, HandoverLine10; ready12, processing8, handed10. Не увеличивать accepted или сумму услуг от split.

## Команды и исправления

Accept: рольReception+, комплектность, текущая version, транзакционный номер и snapshots. Schedule: срок Berlin/дата, причина изменения, событие; изменение срока пары не меняет все30 без явного выбора. Start/Complete/QC проверяют assignment, услуги и состояние. Handover проверяет ready, recipient и политику долга; транзакция пишет событие, линии, освобождение ActiveAssetVisit и FileJob документа. При отмене незавершенного визита ActiveAssetVisit закрывается только после зафиксированного возврата вещи/подтверждения отсутствия хранения; Cancelled не означает физически выдано.

Draft хранится через явное сохранение, UI предупреждает об несохраненных изменениях. Отбрасывание Draft — не удаление принятого заказа. Любое значимое изменение после приема создает revision и reason; согласование клиента при изменении цены/объема фиксируется отдельно. Нельзя перезаписать старую дату/цену/факт работы.

DueStatus: no_due/on_time/due_today/overdue по Europe/Berlin для outstanding, не по UTC-дате сотрудника. PaymentStatus: unpaid/partial/paid/overpaid/disputed на основе ledger; отдельная видимость долга после выдачи.

[Цена](SERVICE_PRICING.md) · [Выдача/финансы](FINANCIAL_BOUNDARIES.md) · [Сценарии](OPERATIONAL_TEST_SCENARIOS.md).

[Модель](../01-System-Architecture/DOMAIN_MODEL.md) · [Словарь полей](../01-System-Architecture/DATA_DICTIONARY.md) · [Обзор](../00-Project-Management/ARCHITECTURE_SUMMARY_RU.md).


## Stage05 — внутреняя регистрация

Текущие команды реализуют только Draft → Registered. Номер RS означает внутренний визит, а не согласованные услуги, стоимость, оплату, обработку или готовность. Accepted и последующие производственные этапы остаются проектом. HandedOver поддерживается только как подготовленный исторический снимок в изолированных тестах; команды выдачи/снятия active hold отсутствуют. [Фактический контракт](ORDER_AND_ASSET_IMPLEMENTATION.md).

## Stage06 — первый коммерческий Accepted (05.11.2026)

К исторической регистрации Stage05 добавлен отдельный переход Registered→Accepted: актуальный server review и явная запись сотрудником способа/стороны/основания согласования. Ни номер, ни состав/количество/приемные даты, ни customer snapshot не меняются. WorkLot остается в прежнем операционном состоянии; active AS не освобождается. Старый register replay возвращает историческую квитанцию, не понижает текущий lifecycle.

Accepted означает один immutable commercial snapshot с net/tax/gross и policy, а не оплату/счет/работу/готовность/выдачу. Кнопок Schedule/Start/QC/Handover/Cancel/unlock нет. Post-Accepted corrections требуют будущих отдельных команд. [Фактический контракт](SERVICES_PRICING_IMPLEMENTATION.md).
