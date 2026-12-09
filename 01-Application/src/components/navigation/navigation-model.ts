import type { TranslationKey } from "@/localization/dictionaries/german";
import type { WorkspaceId } from "@/workspaces/workspace-model";
import type { AccessPermission } from "@/staff-access/access-contract";

// F58: the menu of Studio OS in the four groups of the STAGE_11 design (owner decisions 09.12.2026,
// 03-Documentation/05-Development-Stages/S11_F72_F58_PROPOSAL.md). An item appears only when its screen exists
// and the employee holds its permission; items without a screen (Attention, Overview, Automation) are
// added here with one line when their screen arrives. The personal set of items (F66) will filter this list further.
export type NavigationGroup = "navGroupDesk" | "navGroupPeople" | "navGroupMoney" | "navGroupStudio";
export type NavigationItem = Readonly<{
  id: string;
  href: string;
  /** The workspace whose path marks this item as the current page; anchors never become current. */
  workspace?: WorkspaceId;
  group: NavigationGroup;
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
  /** Physical key after G (`KeyboardEvent.code`), so the sequence works on German and Russian layouts. */
  key: `Key${Uppercase<string>}`;
  permission: AccessPermission;
  icon: string;
  badge?: "queue";
  /** The field this item focuses on its page (see use-navigation-focus.ts). */
  anchor?: NavigationAnchor;
}>;

export const navigationGroups: readonly NavigationGroup[] = ["navGroupDesk", "navGroupPeople", "navGroupMoney", "navGroupStudio"];

export const navigationItems: readonly NavigationItem[] = Object.freeze([
  { id: "today", href: "/operations", workspace: "overview", group: "navGroupDesk", labelKey: "navToday", descriptionKey: "navTodayHint", key: "KeyS", permission: "workspace:overview", icon: "M3 12 12 4l9 8M5 10v10h14V10" },
  // Until the intake screen of F65, Intake starts where an order starts today: the customer search (owner decision 09.12.2026).
  { id: "intake", href: "/customers#intake", group: "navGroupDesk", labelKey: "navIntake", descriptionKey: "navIntakeHint", key: "KeyN", permission: "orders:create", icon: "M12 5v14M5 12h14", anchor: "intake" },
  { id: "workshop", href: "/processing", workspace: "processing", group: "navGroupDesk", labelKey: "navWorkshop", descriptionKey: "navWorkshopHint", key: "KeyW", permission: "workspace:processing", icon: "M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z", badge: "queue" },
  { id: "pickup", href: "/orders#pickup", group: "navGroupDesk", labelKey: "navPickup", descriptionKey: "navPickupHint", key: "KeyB", permission: "pickup:read", anchor: "pickup", icon: "M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 12h10" },
  { id: "orders", href: "/orders", workspace: "orders", group: "navGroupDesk", labelKey: "navOrders", descriptionKey: "navOrdersHint", key: "KeyO", permission: "workspace:orders", icon: "M7 4h10l2 4v12H5V8zM5 8h14M10 12h4" },
  { id: "customers", href: "/customers", workspace: "customers", group: "navGroupPeople", labelKey: "navCustomers", descriptionKey: "navCustomersHint", key: "KeyK", permission: "workspace:customers", icon: "M16 19a4 4 0 0 0-8 0M12 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6" },
  { id: "organizations", href: "/organizations", workspace: "organizations", group: "navGroupPeople", labelKey: "navOrganizations", descriptionKey: "navOrganizationsHint", key: "KeyU", permission: "workspace:organizations", icon: "M4 20V8l8-4 8 4v12M9 20v-5h6v5M8 10h.01M12 10h.01M16 10h.01" },
  { id: "letters", href: "/communication", workspace: "communication", group: "navGroupPeople", labelKey: "navLetters", descriptionKey: "navLettersHint", key: "KeyM", permission: "workspace:communication", icon: "M4 6h16v12H4zM4 7l8 6 8-6" },
  { id: "documents", href: "/invoices", workspace: "invoices", group: "navGroupMoney", labelKey: "navDocumentsMenu", descriptionKey: "navDocumentsHint", key: "KeyD", permission: "workspace:invoices", icon: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" },
  { id: "finance", href: "/finance", workspace: "finance", group: "navGroupMoney", labelKey: "navFinance", descriptionKey: "navFinanceHint", key: "KeyF", permission: "workspace:finance", icon: "M4 7h16v10H4zM4 11h16M8 15h3" },
  { id: "shifts", href: "/shifts", workspace: "shifts", group: "navGroupStudio", labelKey: "navShifts", descriptionKey: "navShiftsHint", key: "KeyZ", permission: "workspace:shifts", icon: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18" },
  { id: "stock", href: "/inventory", workspace: "inventory", group: "navGroupStudio", labelKey: "navStock", descriptionKey: "navStockHint", key: "KeyL", permission: "workspace:inventory", icon: "M4 8l8-4 8 4v10l-8 4-8-4zM4 8l8 4 8-4M12 12v10" },
  { id: "charts", href: "/reports", workspace: "reports", group: "navGroupStudio", labelKey: "navCharts", descriptionKey: "navChartsHint", key: "KeyC", permission: "workspace:reports", icon: "M4 19h16M6 15l4-5 3 3 5-7" },
  { id: "settings", href: "/settings", workspace: "settings", group: "navGroupStudio", labelKey: "navSettings", descriptionKey: "navSettingsHint", key: "KeyE", permission: "workspace:settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12h2M3 12h2M12 3v2M12 19v2M17 7l1.5-1.5M5.5 18.5 7 17M17 17l1.5 1.5M5.5 5.5 7 7" },
] satisfies NavigationItem[]).map(item => Object.freeze(item)) as readonly NavigationItem[];

/** The items this employee sees, by group. F66 will add the personal set the manager chooses. */
export function visibleNavigation(hasPermission: (permission: AccessPermission) => boolean) {
  return navigationGroups.map(group => ({ group, items: navigationItems.filter(item => item.group === group && hasPermission(item.permission)) }))
    .filter(entry => entry.items.length);
}

/** The letter shown for an item's shortcut, e.g. "S" for G then S. */
export const shortcutLetter = (item: NavigationItem) => item.key.slice(3);

/** Asks a page to focus the field of an anchored item (Intake, Pickup), also when the page is already open. */
export const navigationFocusEvent = "rs-navigation-focus";
export type NavigationAnchor = "intake" | "pickup";

/**
 * The collapsed rail is 76 px wide; words longer than that break at the syllables listed in the dictionary
 * (navRailHyphenation, "-" marks a break). Browsers' own hyphenation differs between engines, so the breaks are explicit.
 */
export function railLabel(label: string, hyphenation: string) {
  const breaks = new Map(hyphenation.split(/\s+/).filter(Boolean).map(word => [word.replaceAll("-", ""), word.replaceAll("-", "\u00AD")]));
  return label.replace(/[\p{L}\p{M}]+/gu, word => breaks.get(word) ?? word);
}
