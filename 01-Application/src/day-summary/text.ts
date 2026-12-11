const de = {
  title: 'Tagesabschluss', snapshot: 'Stand', refresh: 'Aktualisieren',
  loading: 'Tagesübersicht wird geladen …', failed: 'Die Tagesübersicht ist derzeit nicht verfügbar.',
  floor: 'Im Studio', unit: 'Einheit', pair: 'Paare', piece: 'Stück',
  intake: 'In Abstimmung', working: 'Vor der Prüfung', review: 'Zur Prüfung', rework: 'Nacharbeit', ready: 'Freigegeben',
  issued: 'Heute ausgegeben', attention: 'Offene Entscheidungen', overdue: 'Aufträge über Termin',
  stopped: 'Gestoppte Partien', corrections: 'Offene Zeitkorrekturen', stock: 'Heute erfasste Bestandsabweichungen',
  openShifts: 'Offene Schichten', shifts: 'Schichtjournal', start: 'Beginn', onBreak: 'Pause', onShift: 'Im Dienst',
  noShifts: 'Alle Schichten sind geschlossen.', detail: 'Partien', none: 'Keine Partien in dieser Ansicht.',
  noAssignee: 'Noch nicht zugewiesen', assignee: 'Zuständig', service: 'Leistung', reason: 'Grund', instruction: 'Aufgabe',
  due: 'Termin', hold: 'Unterbrochen', awaiting: 'Kundenentscheidung',
  all: 'Alle Phasen', inventoryScope: 'Aktueller Bestand, einschließlich Vortagen',
  state: 'Arbeitsphase',
  pauses: 'Anmeldung gesperrt (7 Tage)', pauseLine: '{attempts} falsche Passwörter', pauseProfiles: 'Profile', pauseUnknown: '{n} unbekannte Benutzernamen',
  pauseHelp: 'Zu viele falsche Passwörter auf dem Anmeldebildschirm: Anmelden mit Passwort war 10 Minuten gesperrt.',
  pauseRunning: 'gesperrt bis {time}', pauseClear: 'Sperre aufheben', pauseClearTitle: 'Anmeldesperre aufheben?',
  pauseClearText: 'Anmelden mit Passwort ist sofort wieder für alle möglich. Die Grenzen bleiben gleich: Bei weiteren falschen Passwörtern sperrt der Bildschirm erneut.',
  pauseCleared: 'Sperre aufgehoben. Anmelden ist wieder möglich.', pauseAlreadyOver: 'Die Sperre war bereits abgelaufen.',
  pauseClearedBy: 'aufgehoben von {name} um {time}', pauseClearFailed: 'Die Sperre konnte nicht aufgehoben werden. Bitte erneut versuchen.',
} as const;

type Text = Record<keyof typeof de,string>;
const ru: Text = {
  title: 'Итог дня', snapshot: 'Обновлено', refresh: 'Обновить',
  loading: 'Загружаем итог дня…', failed: 'Сейчас не удалось получить итог дня.',
  floor: 'В студии', unit: 'Единица учёта', pair: 'Пары', piece: 'Изделия в шт.',
  intake: 'На согласовании', working: 'До контроля', review: 'На проверке', rework: 'На доработке', ready: 'Прошли контроль',
  issued: 'Выдано сегодня', attention: 'Требуют внимания', overdue: 'Просроченные заказы',
  stopped: 'Остановленные партии', corrections: 'Поправки времени на утверждение', stock: 'Расхождения при пересчёте за день',
  openShifts: 'Открытые смены', shifts: 'Журнал смен', start: 'Начало', onBreak: 'Перерыв', onShift: 'На смене',
  noShifts: 'Все смены закрыты.', detail: 'Партии', none: 'Здесь пока нет партий.',
  noAssignee: 'Мастер не назначен', assignee: 'Ответственный', service: 'Услуга', reason: 'Причина', instruction: 'Задание',
  due: 'Срок', hold: 'Работа остановлена', awaiting: 'Решение клиента',
  all: 'Все этапы', inventoryScope: 'Сейчас в студии, включая партии с прошлых дней',
  state: 'Этап работы',
  pauses: 'Вход приостанавливался (7 дней)', pauseLine: 'неверных паролей: {attempts}', pauseProfiles: 'Профили', pauseUnknown: 'неизвестных логинов: {n}',
  pauseHelp: 'Слишком много неверных паролей на экране входа: вход по паролю был закрыт на 10 минут.',
  pauseRunning: 'закрыт до {time}', pauseClear: 'Снять паузу', pauseClearTitle: 'Снять паузу входа?',
  pauseClearText: 'Вход по паролю сразу снова откроется для всех. Пороги не меняются: при новых неверных паролях экран снова закроется.',
  pauseCleared: 'Пауза снята, вход снова открыт.', pauseAlreadyOver: 'Пауза уже закончилась.',
  pauseClearedBy: 'снята: {name}, {time}', pauseClearFailed: 'Не удалось снять паузу. Попробуйте ещё раз.',
};
export const dayText = { de, ru };
export type DayText = Text;
