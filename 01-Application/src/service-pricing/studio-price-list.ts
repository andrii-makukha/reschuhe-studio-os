import type { PricingLine, ServiceDirection } from './pricing-contract';

type StudioRate = {
  code: string; de: string; ru: string; unit: 'pair' | 'piece';
  kind: 'base' | 'extra' | 'inspection'; cents: number | null;
  familyCents?: number; direction: ServiceDirection;
};

function rate(code: string, de: string, ru: string, cents: number | null, unit: StudioRate['unit'] = 'piece',
  kind: StudioRate['kind'] = 'base', familyCents?: number): StudioRate {
  return { code: 'RS_' + code, de, ru, cents, unit, kind, familyCents, direction: code === 'PROTECT' ? 'protection' : 'cleaning' };
}

export const studioRates: readonly StudioRate[] = [
  rate('SHOE_S', 'S · Kinderschuhe bis EU 30', 'S · Детская обувь до EU 30 включительно', 1699, 'pair', 'base', 5799),
  rate('SHOE_M', 'M · Niedrige Schuhe', 'M · Низкая обувь', 1999, 'pair', 'base', 6999),
  rate('SHOE_L', 'L · Hohe Schuhe', 'L · Высокая обувь', 2999, 'pair', 'base', 10999),
  rate('SMALL', 'Kleine Artikel', 'Небольшие изделия', 1699),
  rate('CASE_SM', 'Koffer S/M', 'Чемодан S/M', 3999),
  rate('CASE_L', 'Großer Koffer', 'Большой чемодан', 4999),
  rate('BUGGY', 'Einzelkinderwagen / Buggy', 'Одноместная коляска / прогулочная коляска', 5999),
  rate('DOUBLE_SEAT', 'Geschwisterwagen oder Kindersitz', 'Двухместная коляска или детское автокресло', 7999),
  rate('PROTECT', 'Imprägnierung / Schutz', 'Защитная пропитка', 699, 'pair', 'extra'),
  rate('INTENSIVE', 'Intensivbehandlung', 'Интенсивная обработка', 999, 'pair', 'extra'),
  rate('WHITE_SOLE', 'Weiße Sohle', 'Чистка светлой подошвы', 1499, 'pair', 'extra'),
  rate('BAGS', 'Taschen & Rucksäcke', 'Сумки и рюкзаки', null, 'piece', 'inspection'),
  rate('SPORT', 'Helme & Sportausrüstung', 'Шлемы и спортивное снаряжение', null, 'piece', 'inspection'),
  rate('LUGGAGE', 'Gepäck in Sondergrößen und -formen', 'Багаж нестандартных размеров и форм', null, 'piece', 'inspection'),
  rate('BABY', 'Kinderwagenmodule & weitere Babyartikel', 'Модули колясок и другие детские изделия', null, 'piece', 'inspection'),
  rate('HOME', 'Zuhause & Haustiere', 'Изделия для дома и питомцев', null, 'piece', 'inspection'),
  rate('MOTOR', 'Motorradbekleidung & Protektoren', 'Мотоодежда и протекторы', null, 'piece', 'inspection'),
  rate('LEATHER', 'Lederwaren & Accessoires', 'Кожаные изделия и аксессуары', null, 'piece', 'inspection'),
  rate('SPECIAL', 'Besondere Stücke, technische Artikel & Sets', 'Особые изделия, технические изделия и комплекты', null, 'piece', 'inspection'),
];
export const studioRateByCode = new Map(studioRates.map(row => [row.code, row]));
export const studioDetails: Readonly<Record<string,{de:string;ru:string}>> = {
  RS_SHOE_S:{de:'Alltagsschuhe für Kinder bis einschließlich EU 30.',ru:'Повседневная детская обувь до EU 30 включительно.'},
  RS_SHOE_M:{de:'Sneaker, Halbschuhe, Sandalen und niedrige Arbeitsschuhe.',ru:'Кроссовки, полуботинки, сандалии и низкая рабочая обувь.'},
  RS_SHOE_L:{de:'Stiefel, hohe Sneaker, Wander- und Arbeitsschuhe.',ru:'Сапоги, высокие кроссовки, высокие трекинговые и рабочие ботинки.'},
  RS_SMALL:{de:'Alltagshandschuhe, Mützen, Kappen und kleine Textilaccessoires.',ru:'Повседневные перчатки, шапки, кепки и небольшие текстильные аксессуары.'},
  RS_PROTECT:{de:'Schutz vor Nässe und Schmutz.',ru:'Защита от влаги и грязи.'},
  RS_INTENSIVE:{de:'Bei starkem Schmutz oder Geruch.',ru:'При сильном загрязнении или запахе.'},
  RS_WHITE_SOLE:{de:'Intensivreinigung geeigneter heller Sohlen.',ru:'Интенсивная чистка подходящих светлых подошв.'}
};
export const included = { de: 'Reinigung, Trocknung und Desinfektion sind im Grundpreis enthalten.',
  ru: 'В базовую цену входят чистка, сушка и дезинфекция.' };
export function suitableStudioRate(code:string,item:{category:string;size:string|null;unit:'pair'|'piece'}) {
  const row=studioRateByCode.get(code);
  if(!row) return true;
  if(row.unit!==item.unit) return false;
  if(code==='RS_SHOE_S') {
    const size=/^(?:EU\s*)?(\d+(?:[.,]\d+)?)$/i.exec(item.size??'');
    if(size && Number(size[1]!.replace(',','.'))>30) return false;
  }
  if(item.unit==='piece') {
    const article=studioRates.find(r=>r.unit==='piece'&&(r.ru===item.category||r.de===item.category));
    if(article && article.code!==code) return false;
  }
  return true;
}
export const studioPriceSource = 'ReSchuhe · Leistungen & Preise · A2 · 2026-11';
export type FamilyPrice = { category: string; totalCents: number; lineCents: number };

export function familyShares(kind: 'B2C' | 'B2B', lines: readonly PricingLine[], positions: ReadonlyMap<string, number>) {
  const result = new Map<string, FamilyPrice>();
  if (kind !== 'B2C') return result;
  for (const rate of studioRates) {
    const total = rate.familyCents;
    if (!total) continue;
    const group = lines.filter(line => line.service.code === rate.code);
    if (group.reduce((sum, line) => sum + line.quantity, 0) !== 4 ||
        !group.every(line => line.unit === 'pair' && line.source === 'catalog' && line.basis === 'GROSS' &&
          line.priceVersion?.sourceNote === studioPriceSource && line.unitPriceCents === rate.cents)) continue;
    let remainder = total % 4;
    for (const line of group.sort((a, b) => positions.get(a.orderItemId)! - positions.get(b.orderItemId)!)) {
      const extra = Math.min(remainder, line.quantity);
      result.set(line.id, { category: rate.code.slice(-1), totalCents: total, lineCents: Math.floor(total / 4) * line.quantity + extra });
      remainder -= extra;
    }
  }
  return result;
}
