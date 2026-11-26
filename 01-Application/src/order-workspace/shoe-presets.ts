import type { Locale } from '@/localization/messages';
import { ORDER_FIELD_LIMITS } from './order-contract';
import type { OrderEditorValues } from './order-editor';

export interface ShoeOption {
  key: string;
  de: string;
  ru: string;
  group?: string;
}

export const shoeTypes: readonly ShoeOption[] = [
  { key: 'sneaker', de: 'Sneaker', ru: 'Кроссовки' },
  { key: 'running', de: 'Laufschuhe', ru: 'Беговые кроссовки' },
  { key: 'football', de: 'Fußballschuhe', ru: 'Футбольные бутсы' },
  { key: 'low', de: 'Halbschuhe', ru: 'Полуботинки' },
  { key: 'loafer', de: 'Loafer', ru: 'Лоферы' },
  { key: 'ankle', de: 'Stiefeletten', ru: 'Ботильоны' },
  { key: 'boots', de: 'Stiefel', ru: 'Сапоги' },
  { key: 'hiking', de: 'Wanderschuhe', ru: 'Трекинговые ботинки' },
  { key: 'sandals', de: 'Sandalen', ru: 'Сандалии' },
  { key: 'pumps', de: 'Pumps', ru: 'Туфли-лодочки' },
];
export const shoeBrands = ['adidas', 'ASICS', 'Birkenstock', 'Clarks', 'Converse', 'Dr. Martens', 'ECCO', 'HOKA', 'New Balance', 'Nike', 'On', 'PUMA', 'Salomon', 'Timberland', 'UGG', 'Vans'];
export const shoeModels: Readonly<Partial<Record<string, readonly string[]>>> = {
  adidas: ['Gazelle', 'Samba', 'Stan Smith', 'Superstar'], ASICS: ['GEL-1130', 'GEL-KAYANO'],
  Birkenstock: ['Arizona', 'Boston'], Converse: ['Chuck Taylor All Star'], 'Dr. Martens': ['1460', '1461'],
  'New Balance': ['530', '574', '990'], Nike: ['Air Force 1', 'Air Max 90', 'Dunk'],
  PUMA: ['Suede'], Salomon: ['XT-6'], Vans: ['Old Skool', 'Sk8-Hi'],
};
export const shoeSizes = Array.from({ length: 69 }, (_, i) => 'EU ' + (18 + i / 2));
export const shoeMaterials: readonly ShoeOption[] = [
  { key: 'smooth', de: 'Glattleder', ru: 'Гладкая кожа' },
  { key: 'suede', de: 'Veloursleder', ru: 'Замша' },
  { key: 'nubuck', de: 'Nubukleder', ru: 'Нубук' },
  { key: 'textile', de: 'Textil', ru: 'Текстиль' },
  { key: 'mesh', de: 'Mesh', ru: 'Сетка' },
  { key: 'synthetic', de: 'Kunstleder', ru: 'Искусственная кожа' },
  { key: 'rubber', de: 'Gummi', ru: 'Резина' },
];
export const shoeColors: readonly ShoeOption[] = [
  { key: 'white', de: 'Weiß', ru: 'Белый' }, { key: 'black', de: 'Schwarz', ru: 'Чёрный' },
  { key: 'grey', de: 'Grau', ru: 'Серый' }, { key: 'beige', de: 'Beige', ru: 'Бежевый' },
  { key: 'brown', de: 'Braun', ru: 'Коричневый' }, { key: 'blue', de: 'Blau', ru: 'Синий' },
  { key: 'green', de: 'Grün', ru: 'Зелёный' }, { key: 'red', de: 'Rot', ru: 'Красный' },
  { key: 'pink', de: 'Rosa', ru: 'Розовый' }, { key: 'yellow', de: 'Gelb', ru: 'Жёлтый' },
];
export const visitConditions: readonly ShoeOption[] = [
  { key: 'light', de: 'Leicht verschmutzt', ru: 'Лёгкое загрязнение', group: 'soiling' },
  { key: 'moderate', de: 'Mäßig verschmutzt', ru: 'Умеренное загрязнение', group: 'soiling' },
  { key: 'heavy', de: 'Stark verschmutzt', ru: 'Сильное загрязнение', group: 'soiling' },
  { key: 'wet', de: 'Feucht bei Annahme', ru: 'Влажная при приёмке' },
  { key: 'wear', de: 'Sohle abgenutzt', ru: 'Износ подошвы' },
  { key: 'prior', de: 'Frühere Reparatur sichtbar', ru: 'Следы прежнего ремонта' },
];
const separator = ' / ';
export function matchesOption(value: string, option: ShoeOption) {
  return value === option.de || value === option.ru;
}
export function hasOption(value: string, option: ShoeOption) {
  return value.split(separator).some(part => matchesOption(part, option));
}
export function toggleOption(value: string, option: ShoeOption, options: readonly ShoeOption[], locale: Locale) {
  const parts = value ? value.split(separator) : [];
  if (hasOption(value, option)) return parts.filter(part => !matchesOption(part, option)).join(separator);
  const retained = option.group ? parts.filter(part => !options.some(other => other.group === option.group && matchesOption(part, other))) : parts;
  // Continue in the recorded language if an employee changes the application language mid-visit.
  const known = options.find(other => other.de !== other.ru && hasOption(value, other));
  const language = known ? (parts.includes(known.de) ? 'de' : 'ru') : locale;
  return [...retained, option[language]].join(separator);
}
export function shoeDescription(values: Pick<OrderEditorValues, 'category' | 'brand' | 'model' | 'color' | 'material' | 'size'>) {
  if (!values.category.trim()) return '';
  return [values.category, values.brand, values.model, values.color, values.material, values.size]
    .map(part => part.trim()).filter(Boolean).reduce((result, part) => {
      const joined = result ? result + ' · ' + part : part;
      return joined.length <= ORDER_FIELD_LIMITS.description ? joined : result;
    }, '');
}
export function withShoeDescription(values: OrderEditorValues, patch: Partial<OrderEditorValues>) {
  if (patch.description !== undefined || (values.description && values.description !== shoeDescription(values))) return patch;
  return { ...patch, description: shoeDescription({ ...values, ...patch }) };
}
