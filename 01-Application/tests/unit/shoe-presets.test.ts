import { describe, expect, it } from 'vitest';
import { emptyOrderValues } from '../../src/order-workspace/order-editor';
import { ORDER_FIELD_LIMITS } from '../../src/order-workspace/order-contract';
import { hasOption, shoeDescription, shoeMaterials, toggleOption, visitConditions, withShoeDescription } from '../../src/order-workspace/shoe-presets';

describe('shoe and inspection presets', () => {
  it('updates a generated description but preserves verbatim custom descriptions', () => {
    const values = { ...emptyOrderValues(), category: 'Sneaker', brand: 'ASICS', size: 'EU 42' };
    const built = { ...values, description: shoeDescription(values) };
    expect(withShoeDescription(built, { brand: 'Nike' }).description).toBe('Sneaker · Nike · EU 42');
    expect(withShoeDescription({ ...built, description: 'Gift from father' }, { color: 'Weiß' })).toEqual({ color: 'Weiß' });
    expect(withShoeDescription(built, { description: 'Two-tone upper' })).toEqual({ description: 'Two-tone upper' });
    expect(shoeDescription({ ...values, category: '' })).toBe('');
    const long = { ...values, color: 'a'.repeat(200), model: 'b'.repeat(200), material: 'c'.repeat(200) };
    expect(shoeDescription(long).length).toBeLessThanOrEqual(ORDER_FIELD_LIMITS.description);
    expect(shoeDescription(long)).toContain('EU 42');
  });

  it('removes just the selected material across languages and retains a custom entry', () => {
    const [leather, suede] = shoeMaterials;
    const existing = 'Individuelles Obermaterial / Glattleder';
    const added = toggleOption(existing, suede!, shoeMaterials, 'ru');
    expect(added).toBe(existing + ' / Veloursleder');
    expect(hasOption(added, leather!)).toBe(true);
    expect(toggleOption(added, leather!, shoeMaterials, 'ru')).toBe('Individuelles Obermaterial / Veloursleder');
  });

  it('replaces only the mutually exclusive soiling grade, without assuming a finding', () => {
    const [light, , heavy, wet] = visitConditions;
    expect(emptyOrderValues().conditionNote).toBe('');
    const first = toggleOption('Особая примета', light!, visitConditions, 'ru');
    const both = toggleOption(first, wet!, visitConditions, 'ru');
    expect(toggleOption(both, heavy!, visitConditions, 'de')).toBe('Особая примета / Влажная при приёмке / Сильное загрязнение');
  });
});
