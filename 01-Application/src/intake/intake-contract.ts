import type { VisitDefect } from "@/order-workspace/defect-location";
import type { RateMap, RateSize, ShelfCapacity } from "./intake-rules";

/** S11 / F65: the one-screen intake. Pairs of private customers only; organisations, lots and pieces go through the card. */
export type IntakeAction = "context" | "draft" | "save" | "scan" | "accept" | "cancel" | "discard-photo";

/** One pair as the screen keeps it; option keys come from shoe-presets, never translated text. */
export interface IntakePairInput {
  readonly key: string;
  readonly itemId: string | null;
  /** A pair known by its AS number (repeat visit, S09): its characteristics come from the passport. */
  readonly assetId: string | null;
  readonly type: string;
  readonly brand: string;
  readonly model: string;
  readonly size: string;
  readonly colors: readonly string[];
  readonly materials: readonly string[];
  readonly conditions: readonly string[];
  readonly defects: readonly VisitDefect[];
}
export interface IntakeSaveInput {
  readonly action: "save";
  readonly orderId: string | null;
  readonly expectedVersion: number | null;
  readonly customerId: string;
  readonly locale: "de" | "ru";
  readonly pairs: readonly IntakePairInput[];
}
export interface IntakeSaveResult { readonly orderId: string; readonly version: number; readonly items: readonly { readonly key: string; readonly itemId: string }[] }

export interface IntakeOffer {
  readonly code: string;
  readonly size: RateSize | null;
  readonly kind: "base" | "extra";
  readonly serviceId: string;
  readonly priceVersionId: string;
  readonly nameDe: string;
  readonly nameRu: string;
  readonly grossCents: number;
  readonly rateBps: number;
}
export interface IntakeDraftSummary { readonly orderId: string; readonly customerName: string; readonly customerNumber: string; readonly pairs: number; readonly updatedAt: number }
export interface IntakeContext {
  readonly now: number;
  readonly due: { readonly date: string; readonly minutes: number };
  readonly serviceDays: number;
  readonly rateMap: RateMap;
  readonly capacity: ShelfCapacity;
  /** Pairs on each fixed shelf now (tags not yet handed over). */
  readonly occupied: Readonly<Record<string, number>>;
  readonly offers: readonly IntakeOffer[];
  readonly issuerReady: boolean;
  /** F37 shift plan of today: pairs at risk of missing their date, and whether the dry box can take a new load. */
  readonly load: { readonly atRisk: number; readonly overdue: number; readonly dryBox: "free" | "full" | "out" | "none" };
  readonly drafts: readonly IntakeDraftSummary[];
}

export interface IntakePhoto { readonly id: string; readonly itemId: string; readonly at: number }
export interface IntakeDraftView {
  readonly orderId: string;
  readonly version: number;
  readonly customer: { readonly id: string; readonly number: string; readonly displayName: string; readonly phone: string | null; readonly version: number };
  readonly pairs: readonly (IntakePairInput & { readonly assetNumber: string | null })[];
  readonly photos: readonly IntakePhoto[];
}

/** A scanned AS number: the pair's passport and its owner, for a repeat visit. */
export interface IntakeScanResult {
  readonly customer: IntakeDraftView["customer"];
  readonly pair: IntakePairInput & { readonly assetNumber: string };
}

export type PaymentPlan = { readonly choice: "paid"; readonly source: "till" | "bank" } | { readonly choice: "invoice" };
export interface IntakeAcceptInput {
  readonly action: "accept";
  readonly commandId: string;
  readonly orderId: string;
  readonly expectedVersion: number;
  readonly locale: "de" | "ru";
  readonly shelves: Readonly<Record<string, string>>;
  /** Per order item: the price versions of the chosen services (one base rate, extras). */
  readonly services: Readonly<Record<string, readonly string[]>>;
  readonly agreementConfirmed: true;
  readonly payment: PaymentPlan;
  /** The gross total the employee showed the customer; a different total on the server stops the acceptance. */
  readonly expectedGrossCents: number;
}
export interface IntakeAcceptResult {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly assets: readonly string[];
  readonly tags: readonly string[];
  readonly grossCents: number;
  readonly due: { readonly date: string; readonly minutes: number };
  /** Steps after the commercial acceptance; a failed step is repeated with the same command. */
  readonly photos: "done" | "failed";
  readonly document: { readonly number: string } | "failed" | "not-ready" | "address-required";
}

export const INTAKE_PHOTO_TTL_MS = 24 * 60 * 60_000;
export const INTAKE_MAX_PHOTOS_PER_PAIR = 12;
export type IntakeErrorCode = "INVALID_INPUT" | "CONFLICT" | "NOT_AVAILABLE" | "SHELF_FULL" | "PRICE_CHANGED" | "NOT_READY" | "FORBIDDEN" | "UNAUTHENTICATED" | "STORAGE_UNAVAILABLE"
  | "INVALID_PHOTO" | "PHOTO_UNAVAILABLE" | "ASSET_ACTIVE" | "ARCHIVED" | "DEVICE_UNAVAILABLE" | "DEVICE_BUSY" | "DEVICE_CANCELLED" | "DEVICE_TIMEOUT" | "CAMERA_NOT_STARTED" | "PHOTO_DECODER_UNAVAILABLE";
