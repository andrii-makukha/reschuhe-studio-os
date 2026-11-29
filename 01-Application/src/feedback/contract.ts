export const feedbackThemes = ['result', 'timing', 'communication', 'care', 'other'] as const;
export const feedbackSentiments = ['positive', 'neutral', 'negative'] as const;
export type FeedbackTheme = typeof feedbackThemes[number];
export type FeedbackSentiment = typeof feedbackSentiments[number];
export interface FeedbackService {id: string; nameDe: string; nameRu: string}
export interface FeedbackEntry {
  id: string;
  serviceId: string | null;
  theme: FeedbackTheme;
  sentiment: FeedbackSentiment;
  comment: string;
  recordedAt: number;
}
export interface FeedbackView {
  entries: FeedbackEntry[];
  services: FeedbackService[];
  selected: FeedbackEntry | null;
  hasMore: boolean;
}
export const feedbackText = {
  de: {
    title: 'Kundenfeedback', open: 'Feedback ansehen oder erfassen', close: 'Schließen',
    form: 'Rückmeldung erfassen', service: 'Bezug', whole: 'Gesamter Auftrag', theme: 'Thema',
    sentiment: 'Einschätzung des Kunden', comment: 'Aussage des Kunden', save: 'Feedback speichern',
    select: 'Bitte auswählen', saved: 'Feedback gespeichert.', empty: 'Zu diesem Auftrag liegt noch kein Feedback vor.',
    hint: 'Erfassen Sie die Aussage in der Sprache des Kunden. Lassen Sie Namen und Kontaktdaten weg.',
    source: 'Ausgewählte Kundenrückmeldung', history: 'Erfasste Rückmeldungen', unavailable: 'Diese Rückmeldung ist für diesen Auftrag nicht verfügbar.',
    error: 'Feedback konnte nicht geladen oder gespeichert werden.', retry: 'Erneut laden', more: 'Weitere Rückmeldungen',
    themes: {result: 'Ergebnis', timing: 'Termintreue', communication: 'Kommunikation', care: 'Umgang mit dem Artikel', other: 'Anderes Thema'},
    sentiments: {positive: 'Positiv', neutral: 'Neutral', negative: 'Negativ'},
  },
  ru: {
    title: 'Отзывы клиентов', open: 'Посмотреть или записать отзыв', close: 'Закрыть',
    form: 'Записать отзыв', service: 'К чему относится отзыв', whole: 'Заказ в целом', theme: 'Тема',
    sentiment: 'Оценка клиента', comment: 'Слова клиента', save: 'Сохранить отзыв',
    select: 'Выберите вариант', saved: 'Отзыв сохранён.', empty: 'По этому заказу пока нет отзывов.',
    hint: 'Запишите слова клиента на его языке. Имя и контактные данные можно опустить.',
    source: 'Выбранный отзыв клиента', history: 'Записанные отзывы', unavailable: 'Этот отзыв недоступен в данном заказе.',
    error: 'Не удалось загрузить или сохранить отзыв.', retry: 'Загрузить ещё раз', more: 'Ещё отзывы',
    themes: {result: 'Результат', timing: 'Соблюдение сроков', communication: 'Общение', care: 'Обращение с изделием', other: 'Другая тема'},
    sentiments: {positive: 'Положительная', neutral: 'Нейтральная', negative: 'Отрицательная'},
  },
} as const;
