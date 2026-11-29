const de = {
  tab: 'Qualität', title: 'Qualität & Kundenstimmen', period: 'Gesamter Erfassungszeitraum',
  ranking: 'Nacharbeit je Leistung',
  basis: 'Anteil der geprüften Leistungspositionen mit mindestens einer Rückgabe. Jede Position zählt pro Teilpartie einmal.',
  fraction: 'von', latest: 'Neueste Einträge', events: 'Rückgaben zur Nacharbeit',
  voices: 'Themen der Kundenstimmen', sentiment: 'Bewertung',
  allSentiments: 'Alle Bewertungen', allTopics: 'Alle Themen', noTopics: 'Für diese Auswahl liegen noch keine Kundenstimmen vor.',
  reviews: 'Kundenstimmen im Wortlaut', wholeOrder: 'Gesamter Auftrag',
  noChecks: 'Noch keine Entscheidungen aus der Qualitätskontrolle.', noReturns: 'Für diese Leistung wurde keine Nacharbeit angeordnet.',
  claims: 'Reklamationen nach der Ausgabe', noClaims: 'Noch keine Reklamationen erfasst.',
  openClaim: 'Offen', closedClaim: 'Abgeschlossen', openOrder: 'Im Auftrag öffnen',
  source: 'Qualitätsentscheidung', claimSource: 'Reklamation', reason: 'Feststellung der Qualitätskontrolle',
  part: 'Teilpartie', instruction: 'Arbeitsauftrag', observation: 'Meldung des Kunden', outcome: 'Dokumentiertes Ergebnis', tag: 'Etikett',
  loading: 'Qualitätsbericht wird geladen …', failed: 'Der Qualitätsbericht konnte nicht geladen werden.',
  retry: 'Erneut laden', sourceError: 'Dieser Eintrag konnte im Auftrag nicht geöffnet werden.',
  reviewBasis: 'Erfasste Rückmeldungen von Kunden, nach Thema und Bewertung.',
  viewSources: 'Einträge im Auftrag',
};

const ru: typeof de = {
  tab: 'Качество', title: 'Качество и отзывы', period: 'За всё время учёта',
  ranking: 'Доработки по услугам',
  basis: 'Доля проверенных позиций услуги, которые хотя бы раз вернули на доработку. В каждой части партии позиция учитывается один раз.',
  fraction: 'из', latest: 'Последние записи', events: 'Решений о доработке',
  voices: 'Что отмечают клиенты', sentiment: 'Оценка',
  allSentiments: 'Все оценки', allTopics: 'Все темы', noTopics: 'Для этой выборки пока нет отзывов.',
  reviews: 'Что написал или сказал клиент', wholeOrder: 'Заказ в целом',
  noChecks: 'Пока нет решений контроля качества.', noReturns: 'По этой услуге доработка не назначалась.',
  claims: 'Претензии после выдачи', noClaims: 'Претензий пока нет.',
  openClaim: 'Открыта', closedClaim: 'Закрыта', openOrder: 'Открыть в заказе',
  source: 'Решение контроля качества', claimSource: 'Претензия', reason: 'Причина по результатам проверки',
  part: 'Часть партии', instruction: 'Задание мастеру', observation: 'Сообщение клиента', outcome: 'Зафиксированный результат', tag: 'Бирка',
  loading: 'Загружаем отчёт о качестве…', failed: 'Не удалось загрузить отчёт о качестве.',
  retry: 'Повторить', sourceError: 'Не удалось открыть эту запись в карточке заказа.',
  reviewBasis: 'Отзывы клиентов, внесённые в заказы, по теме и оценке.',
  viewSources: 'Записи в заказах',
};

export const qualityText = {de, ru};
