import { matchesOption, shoeColors, shoeDescription, shoeMaterials, shoeTypes, visitConditions, type ShoeOption } from "@/order-workspace/shoe-presets";
import type { OrderItemFieldsInput } from "@/order-workspace/order-contract";
import type { IntakePairInput } from "./intake-contract";

/**
 * F65: a pair of the screen (option keys) as order item fields (text in the screen's language, as the guided editor
 * writes it), and back. Both directions accept German and Russian text, so a draft started in one language resumes.
 */
const separator = " / ";
const names = (keys: readonly string[], options: readonly ShoeOption[], locale: "de" | "ru") =>
  keys.map(key => options.find(option => option.key === key)?.[locale]).filter((name): name is string => !!name).join(separator);
const keysOf = (text: string | null, options: readonly ShoeOption[]) =>
  (text ?? "").split(separator).map(part => options.find(option => matchesOption(part.trim(), option))?.key).filter((key): key is string => !!key);

export function typeKeyOf(category: string | null): string {
  return shoeTypes.find(type => matchesOption((category ?? "").trim(), type))?.key ?? "";
}

export function pairFields(pair: IntakePairInput, locale: "de" | "ru", passport?: { category: string; description: string; brand: string | null; model: string | null; size: string | null; color: string | null; material: string | null; identifyingMarks: string | null }): OrderItemFieldsInput {
  const conditionNote = names(pair.conditions, visitConditions, locale) || null;
  if (pair.assetId && passport) {
    return { mode: "existing", unit: "pair", quantity: 1, assetId: pair.assetId, identityConfirmed: true, ...passport, defects: [...pair.defects], conditionNote, observations: null, dueDate: null };
  }
  const category = shoeTypes.find(type => type.key === pair.type)?.[locale] ?? "";
  const color = names(pair.colors, shoeColors, locale), material = names(pair.materials, shoeMaterials, locale);
  const size = pair.size.trim() ? (/^\d+(?:[.,]\d+)?$/.test(pair.size.trim()) ? "EU " + pair.size.trim().replace(",", ".") : pair.size.trim()) : "";
  const values = { category, brand: pair.brand.trim(), model: pair.model.trim(), color, material, size };
  return {
    mode: "new", unit: "pair", quantity: 1, assetId: null, identityConfirmed: false, category, description: shoeDescription(values),
    brand: values.brand || null, model: values.model || null, size: size || null, color: color || null, material: material || null, identifyingMarks: null,
    defects: [...pair.defects], conditionNote, observations: null, dueDate: null,
  };
}

/** The pair keys of a stored item; the screen keeps its own key, a resumed item uses its id. */
export function pairOf(item: { id: string; assetId: string | null; category: string; brand: string | null; model: string | null; size: string | null; color: string | null; material: string | null; conditionNote: string | null; defects?: readonly IntakePairInput["defects"][number][] }): IntakePairInput {
  return {
    key: item.id, itemId: item.id, assetId: item.assetId && item.assetId.length ? item.assetId : null, type: typeKeyOf(item.category),
    brand: item.brand ?? "", model: item.model ?? "", size: (item.size ?? "").replace(/^EU\s*/i, ""),
    colors: keysOf(item.color, shoeColors), materials: keysOf(item.material, shoeMaterials), conditions: keysOf(item.conditionNote, visitConditions),
    defects: [...(item.defects ?? [])],
  };
}

/** Whether two pairs would write the same item; only differences are saved. */
export const samePair = (a: IntakePairInput, b: IntakePairInput) => JSON.stringify({ ...a, key: "", itemId: null }) === JSON.stringify({ ...b, key: "", itemId: null });
