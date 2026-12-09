import { describe, expect, it } from 'vitest';
import { navigationItems, railLabel, visibleNavigation } from '../../src/components/navigation/navigation-model';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import { permissionsForRoles, type AccessRole } from '../../src/staff-access/access-contract';
import { findWorkspace } from '../../src/workspaces/workspace-model';

const menu = (role: AccessRole) => {
  const granted = new Set(permissionsForRoles([role]));
  return visibleNavigation(permission => granted.has(permission)).map(({ group, items }) => [group, items.map(item => item.id)]);
};

describe('F58 navigation menu', () => {
  it('links every item to an existing screen with a unique shortcut and texts in both languages', () => {
    expect(new Set(navigationItems.map(item => item.id)).size).toBe(navigationItems.length);
    expect(new Set(navigationItems.map(item => item.key)).size).toBe(navigationItems.length);
    expect(navigationItems.every(item => item.key !== 'KeyG')).toBe(true);
    for (const item of navigationItems) {
      if (item.workspace) expect(findWorkspace(item.workspace)?.path).toBe(item.href);
      expect(german[item.labelKey] && russian[item.labelKey] && german[item.descriptionKey] && russian[item.descriptionKey]).toBeTruthy();
    }
    // Pickup is the desk on the orders page, not a new screen; the planned "documents" placeholder is gone from the menu.
    expect(navigationItems.find(item => item.id === 'pickup')).toMatchObject({ href: '/orders#pickup', permission: 'pickup:read', anchor: 'pickup' });
    // Intake starts at the customer search until the intake screen of F65 (owner decision 09.12.2026).
    expect(navigationItems.find(item => item.id === 'intake')).toMatchObject({ href: '/customers#intake', permission: 'orders:create', anchor: 'intake', key: 'KeyN' });
    expect([german.navIntakeHint, russian.navIntakeHint]).toEqual(['Kunden suchen oder anlegen und Auftrag beginnen', 'Найти или добавить клиента и начать заказ']);
    expect(navigationItems.some(item => item.href === '/documents')).toBe(false);
  });

  it('shows each role the items of the approved proposal, in the four groups', () => {
    expect(menu('Management')).toEqual([
      ['navGroupDesk', ['today', 'intake', 'workshop', 'pickup', 'orders']], ['navGroupPeople', ['customers', 'organizations', 'letters']],
      ['navGroupMoney', ['documents', 'finance']], ['navGroupStudio', ['shifts', 'stock', 'charts', 'settings']]]);
    expect(menu('Reception')).toEqual([
      ['navGroupDesk', ['today', 'intake', 'pickup', 'orders']], ['navGroupPeople', ['customers', 'organizations', 'letters']],
      ['navGroupStudio', ['shifts', 'stock', 'settings']]]);
    expect(menu('ProcessingEmployee')).toEqual([['navGroupDesk', ['today', 'workshop']], ['navGroupStudio', ['shifts', 'stock', 'settings']]]);
    expect(menu('Admin')).toEqual([['navGroupDesk', ['today']], ['navGroupStudio', ['shifts', 'settings']]]);
  });
});

describe('collapsed rail labels', () => {
  it('break long words only at listed syllables, with at least three letters on each side', () => {
    for (const dictionary of [german, russian]) {
      const words = navigationItems.flatMap(item => dictionary[item.labelKey].split(/\s+/));
      for (const entry of dictionary.navRailHyphenation.split(/\s+/)) {
        expect(words).toContain(entry.replaceAll('-', ''));
        const parts = entry.split('-');
        expect([parts[0]!.length, parts.at(-1)!.length].every(length => length >= 3), entry).toBe(true);
      }
    }
    expect(railLabel(german.navOrganizations, german.navRailHyphenation)).toBe('Orga\u00ADni\u00ADsa\u00ADtionen');
    expect(railLabel(german.navFinance, german.navRailHyphenation)).toBe(german.navFinance);
  });
});
