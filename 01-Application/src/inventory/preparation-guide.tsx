import type { Locale } from '@/localization/messages';
import { illustrations } from './profile';

const copy = {
  de: {
    title: 'Vor der Anwendung', source: 'Originalkarte ansehen (Russisch)',
    ready: 'Gebrauchsfertig',
    readyHelp: 'Die Produktkarte nennt das Mittel gebrauchsfertig. Unverdünnt wie auf der Karte anwenden.',
    aerosol: 'Sprühdose direkt verwenden',
    aerosolHelp: 'Die Karte beschreibt die Anwendung aus der Originaldose. In der Dose belassen und nach Etikett anwenden.',
    unspecified: 'Verdünnung auf der Karte nicht angegeben',
    unspecifiedHelp: 'Vor dem Ansetzen Etikett oder technisches Datenblatt genau dieses Produkts prüfen.',
    noSource: 'Anleitung noch offen',
    noSourceHelp: 'Für dieses Material ist keine Produktkarte hinterlegt. Etikett oder technisches Datenblatt prüfen.',
    bleach: 'Laut Produktkarte nicht mit Säuren mischen.',
  },
  ru: {
    title: 'Подготовка средства', source: 'Посмотреть исходную карточку (рус.)',
    ready: 'Готово к применению',
    readyHelp: 'В карточке средство указано как готовое. Использовать без разведения по инструкции.',
    aerosol: 'Применять из баллона',
    aerosolHelp: 'В карточке описано нанесение из оригинального баллона. Оставить средство в баллоне и следовать его маркировке.',
    unspecified: 'Разведение в карточке не указано',
    unspecifiedHelp: 'Перед приготовлением раствора сверьте этикетку или технический лист именно этого средства.',
    noSource: 'Инструкция ещё не добавлена',
    noSourceHelp: 'Для этого материала пока нет исходной карточки. Сверьте этикетку или технический лист.',
    bleach: 'По маркировке средства смешивание с кислотами запрещено.',
  },
} as const;

export function PreparationGuide({ code, locale }: { code: string | null; locale: Locale }) {
  const words = copy[locale];
  const known = code !== null && Object.hasOwn(illustrations, code);
  const status = !known ? 'noSource' : code === 'A' || code === 'I' ? 'ready'
    : code === 'D' || code === 'H' ? 'aerosol' : 'unspecified';
  return <aside className="material-preparation" data-preparation={status} lang={locale} aria-label={words.title}>
    <span className="field-help">{words.title}</span>
    <strong>{words[status]}</strong>
    <p>{words[`${status}Help`]}</p>
    {code === 'B' && <p>{words.bleach}</p>}
    {known && <a href={'/inventory/images/' + code} target="_blank" rel="noreferrer">{words.source} ↗</a>}
  </aside>;
}
