import type { CustomerKind, CustomerPage } from '@/customer-workspace/customer-contract';
import type { OrderCustomerSnapshot, OrderDetail, OrderItem, OrderUnit } from '@/order-workspace/order-contract';
import type { AccessErrorCode } from '@/staff-access/access-contract';

export const PRICING_REPLAY_MS = 365 * 24 * 60 * 60_000;
export const PRICING_MAX_LINES = 500;
export const PRICING_PAGE_LIMIT = 20;
export const PRICING_MAX_PAGE_LIMIT = 50;
export const PRICING_MAX_OFFSET = 10_000;
export const PRICING_LIMITS = Object.freeze({ code: 40, name: 160, description: 1_000, reason: 1_000, party: 200, query: 160, categories: 20 });
export const CALCULATION_POLICY_VERSION = 'line-half-up-v1' as const;
export type PriceBasis = 'NET' | 'GROSS';
export type ServiceDirection = 'cleaning' | 'care' | 'drying' | 'disinfection' | 'protection';
export type CatalogStatus = 'active' | 'archived';
export type PricingSource = 'catalog' | 'manual' | 'free';
export type AgreementMethod = 'in_person' | 'phone' | 'external';
export interface PricingPagination { readonly limit?: number; readonly offset?: number }
export type PricingPage<T> = CustomerPage<T>;
export interface ServiceFields {
 readonly nameDe: string; readonly nameRu: string; readonly descriptionDe?: string | null; readonly descriptionRu?: string | null;
 readonly direction: ServiceDirection; readonly units: readonly OrderUnit[];
 /** Empty means all existing categories; nonempty entries match the existing intake category literally. */
 readonly categories: readonly string[]; readonly status: CatalogStatus;
}
export interface ServiceRevision extends Omit<ServiceFields, 'descriptionDe' | 'descriptionRu'> {
 readonly serviceId: string; readonly code: string; readonly version: number;
 readonly descriptionDe: string | null; readonly descriptionRu: string | null; readonly recordedAt: number; readonly recordedBy: string;
}
export interface TaxConfiguration {
 readonly id: string; readonly code: string; readonly version: number; readonly current: boolean; readonly label: string;
 readonly mode: 'vat' | 'unsupported'; readonly rateBps: number | null; readonly reason: string; readonly active: boolean;
 readonly recordedAt: number; readonly recordedBy: string;
}
export interface PriceRevision {
 readonly id: string; readonly serviceId: string; readonly kind: CustomerKind; readonly unit: OrderUnit; readonly version: number;
 readonly current: boolean; readonly amountCents: number; readonly basis: PriceBasis; readonly currency: 'EUR';
 readonly taxConfiguration: TaxConfiguration; readonly sourceNote: string; readonly active: boolean; readonly recordedAt: number; readonly recordedBy: string;
}
export interface CatalogService extends ServiceRevision { readonly prices: readonly PriceRevision[] }
export interface SearchServicesInput extends PricingPagination { readonly query?: string; readonly status?: 'active' | 'all' }
export interface GetServiceInput { readonly serviceId: string }
export interface ServiceHistoryInput extends GetServiceInput, PricingPagination {}
export interface PriceHistoryInput extends GetServiceInput, PricingPagination { readonly kind: CustomerKind; readonly unit: OrderUnit }
export interface TaxHistoryInput extends PricingPagination { readonly code: string }
export interface PricingCommand { readonly commandId: string }
export interface CreateServiceInput extends PricingCommand, ServiceFields { readonly code: string }
export interface ReviseServiceInput extends PricingCommand, ServiceFields { readonly serviceId: string; readonly expectedVersion: number }
export interface SaveTaxConfigurationInput extends PricingCommand {
 readonly code: string; readonly expectedVersion: number; readonly label: string; readonly mode: 'vat' | 'unsupported';
 readonly rate: string | null; readonly reason: string; readonly active: boolean;
}
export interface PublishPriceInput extends PricingCommand {
 readonly serviceId: string; readonly expectedVersion: number; readonly kind: CustomerKind; readonly unit: OrderUnit;
 readonly amount: string; readonly basis: PriceBasis; readonly taxConfigurationId: string;
 readonly sourceNote: string; readonly active: boolean; readonly basisChangeConfirmed?: boolean;
}
export interface GetPricingInput { readonly orderId: string }
export interface CreateCommercialDraftInput extends PricingCommand, GetPricingInput { readonly expectedOrderVersion: number }
export interface CommercialDraftCommand extends PricingCommand, GetPricingInput { readonly expectedVersion: number }
export interface AddPricingSelectionInput extends CommercialDraftCommand {
 readonly orderItemId: string; readonly selections: readonly {serviceId: string; priceVersionId: string}[];
}
export interface AddPricingLineInput extends CommercialDraftCommand { readonly orderItemId: string; readonly serviceId: string; readonly priceVersionId?: string | null }
export interface RefreshPricingLineInput extends CommercialDraftCommand { readonly lineId: string; readonly priceVersionId?: string | null }
export interface SetLinePriceInput extends CommercialDraftCommand {
 readonly lineId: string; readonly source: 'manual' | 'free'; readonly amount: string; readonly basis: PriceBasis;
 readonly taxConfigurationId?: string | null; readonly reason: string; readonly basisChangeConfirmed?: boolean;
}
export interface RemovePricingLineInput extends CommercialDraftCommand { readonly lineId: string }
export interface PricingLine {
 readonly id: string; readonly draftId: string; readonly orderId: string; readonly orderItemId: string; readonly service: ServiceRevision;
 readonly source: PricingSource; readonly priceVersion: PriceRevision | null; readonly unitPriceCents: number | null;
 readonly basis: PriceBasis | null; readonly taxConfiguration: TaxConfiguration | null; readonly reason: string | null;
 readonly unit: OrderUnit; readonly quantity: number; readonly stale: boolean; readonly recordedAt: number; readonly recordedBy: string;
 readonly updatedAt: number; readonly updatedBy: string;
}
export type PricingIssueCode = 'STUDIO_BASE' | 'NO_DRAFT' | 'NO_LINES' | 'ITEM_UNCOVERED' | 'MISSING_PRICE' | 'MISSING_TAX' | 'UNSUPPORTED_TAX' | 'STALE_CONDITIONS' | 'INAPPLICABLE_SERVICE' | 'MONEY_OVERFLOW';
export interface PricingIssue { readonly code: PricingIssueCode; readonly lineId: string | null; readonly orderItemId: string | null }
export interface MoneyLineInput { readonly id: string; readonly quantity: number; readonly unitPriceCents: number; readonly basis: PriceBasis; readonly rateBps: number; readonly familyPrice?: import('./studio-price-list').FamilyPrice }
export interface MoneyLineResult extends MoneyLineInput { readonly netCents: number; readonly taxCents: number; readonly grossCents: number }
export interface TaxGroup { readonly rateBps: number; readonly netCents: number; readonly taxCents: number; readonly grossCents: number }
export interface MoneyCalculation {
 readonly currency: 'EUR'; readonly policyVersion: typeof CALCULATION_POLICY_VERSION; readonly lines: readonly MoneyLineResult[];
 readonly taxGroups: readonly TaxGroup[]; readonly netCents: number; readonly taxCents: number; readonly grossCents: number;
}
export interface CommercialDraft {
 readonly id: string; readonly orderId: string; readonly version: number; readonly createdAt: number; readonly createdBy: string;
 readonly updatedAt: number; readonly updatedBy: string; readonly lines: readonly PricingLine[];
}
export interface AgreementFact {
 readonly method: AgreementMethod; readonly party: string; readonly basis: string; readonly confirmed: true;
 readonly recordedAt: number; readonly recordedBy: string;
}
export interface AcceptedLine {
 readonly familyPrice?: import('./studio-price-list').FamilyPrice;
 readonly id: string; readonly orderItemId: string; readonly serviceId: string; readonly serviceCode: string; readonly serviceVersion: number;
 readonly nameDe: string; readonly nameRu: string; readonly source: PricingSource; readonly priceVersionId: string | null; readonly priceVersion: number | null;
 readonly unit: OrderUnit; readonly quantity: number; readonly unitPriceCents: number; readonly basis: PriceBasis;
 readonly taxConfigurationId: string; readonly taxCode: string; readonly taxVersion: number; readonly taxMode: 'vat'; readonly rateBps: number;
 readonly reason: string | null; readonly assignedBy: string; readonly assignedAt: number;
 readonly netCents: number; readonly taxCents: number; readonly grossCents: number;
}
export type ExpressFees = Readonly<Record<string,string>>;
export interface CommercialSnapshot {
 /** Position ID → accepted surcharge line ID. Absent on ordinary orders and earlier snapshots. */
 readonly expressFees?: ExpressFees;
 readonly expressDates?: Readonly<Record<string,string>>;
 readonly schemaVersion: 1; readonly orderId: string; readonly orderNumber: string; readonly draftId: string; readonly draftVersion: number;
 readonly orderVersion: number; readonly customer: Pick<OrderCustomerSnapshot, 'id' | 'kind' | 'number' | 'displayName'>;
 readonly items: readonly Pick<OrderItem, 'id' | 'orderId' | 'category' | 'description' | 'unit' | 'quantity' | 'assetId' | 'assetNumber' | 'dueDate'>[];
 readonly lines: readonly AcceptedLine[]; readonly calculation: MoneyCalculation; readonly agreement: AgreementFact;
}
export interface CommercialAcceptance { readonly id: string; readonly orderId: string; readonly draftId: string; readonly draftVersion: number; readonly orderVersion: number; readonly snapshot: CommercialSnapshot; readonly recordedAt: number; readonly recordedBy: string }
export interface OrderPricing {
 readonly order: OrderDetail; readonly draft: CommercialDraft | null; readonly acceptance: CommercialAcceptance | null;
 readonly issues: readonly PricingIssue[]; readonly calculation: MoneyCalculation | null; readonly readyForReview: boolean;
}
export interface PricingReview { readonly pricing: OrderPricing; readonly reviewDigest: string; readonly orderVersion: number; readonly draftVersion: number; readonly policyVersion: typeof CALCULATION_POLICY_VERSION }
export interface AcceptPricingInput extends CommercialDraftCommand {
 readonly expressFeeLineIds?: readonly string[]; readonly expressDates?:Readonly<Record<string,string>>;
 readonly expectedOrderVersion: number; readonly reviewDigest: string; readonly agreementMethod: AgreementMethod;
 readonly agreementParty: string; readonly agreementBasis: string; readonly agreementConfirmed: boolean;
}
export type PricingOperation = 'install-studio-list' | 'add-selection' | 'create-service' | 'revise-service' | 'save-tax-configuration' | 'publish-price' | 'create-commercial-draft' | 'add-line' | 'refresh-line' | 'set-line-price' | 'remove-line' | 'accept-pricing';
/** The receipt contains no descriptions, party text, prices or accepted snapshot. Re-read by guarded IDs. */
export interface PricingMutationResult {
 readonly commandId: string; readonly operation: PricingOperation; readonly entityId: string; readonly orderId: string | null;
 readonly draftId: string | null; readonly version: number; readonly orderVersion: number | null; readonly acceptanceId: string | null;
 readonly replayed: boolean; readonly alreadyAccepted: boolean;
}
export type PricingErrorCode = AccessErrorCode | 'NOT_FOUND' | 'INVALID_RELATION' | 'ARCHIVED' | 'LIMIT_REACHED' | 'COMMAND_EXPIRED' | 'REVIEW_REQUIRED' | 'CONDITIONS_INCOMPLETE' | 'STALE_CONDITIONS' | 'IMMUTABLE_COMMERCIAL' | 'DUPLICATE_SERVICE' | 'INVALID_MONEY' | 'MONEY_OVERFLOW' | 'BASIS_CONFIRMATION_REQUIRED' | 'CAPACITY_CHANGED';
export type PricingApiResponse<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: PricingErrorCode | 'INVALID_REQUEST' };
