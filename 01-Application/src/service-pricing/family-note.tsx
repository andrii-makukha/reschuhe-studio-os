import { useLocalization } from '@/localization/localization-provider';
import type { FamilyPrice } from './studio-price-list';
import { Money } from './pricing-presentation';
export function FamilyNote({family}:{family:FamilyPrice}) {
  const {locale}=useLocalization();
  return <p className="inline-notice">{locale==='ru'?'Семейный тариф':'Familienpreis'} {family.category} · {locale==='ru'?'4 пары':'4 Paar'} <Money cents={family.totalCents}/> · {locale==='ru'?'доля позиции':'Anteil dieser Position'} <Money cents={family.lineCents}/></p>;
}
