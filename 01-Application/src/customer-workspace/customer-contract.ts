import type { AccessErrorCode } from '@/staff-access/access-contract';

/** DEVELOPMENT DEFAULT / OWNER REVIEW: customer data stays in the local test/development dataset. */
export type CustomerKind = 'B2C' | 'B2B';
export type CustomerStatus = 'active' | 'archived';
export type CustomerStatusFilter = CustomerStatus | 'all';
export type CustomerSort = 'number-asc' | 'number-desc' | 'name-asc' | 'updated-desc';
export const CUSTOMER_FIELD_LIMITS = Object.freeze({ displayName: 200, firstName: 100, lastName: 100, phone: 80, email: 254, street: 160, houseNumber: 32, addressExtra: 160, postalCode: 32, city: 120, countryCode: 2, legalName: 200, tradingName: 200, roleLabel: 160, unitName: 200, query: 160 });
export const CUSTOMER_PAGE_LIMIT = 20;
export const CUSTOMER_MAX_PAGE_LIMIT = 50;
export const CUSTOMER_MAX_OFFSET = 10_000;
export const CUSTOMER_MAX_UNIT_DEPTH = 8;
export const CUSTOMER_COMMAND_REPLAY_MS = 365 * 24 * 60 * 60_000;

export interface CustomerAddress {
  readonly street: string | null;
  readonly houseNumber: string | null;
  readonly addressExtra: string | null;
  readonly postalCode: string | null;
  readonly city: string | null;
  readonly countryCode: string | null;
}
export type CustomerAddressInput = { [Field in keyof CustomerAddress]?: string | null };
export interface CustomerSummary {
  readonly id: string;
  readonly kind: CustomerKind;
  readonly number: string;
  readonly displayName: string;
  readonly status: CustomerStatus;
  readonly version: number;
  readonly phone: string | null;
  readonly email: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface CustomerAccountBase extends CustomerSummary {
  readonly address: CustomerAddress | null;
  readonly createdBy: string;
  readonly updatedBy: string;
}
export interface PrivateCustomer extends CustomerAccountBase {
  readonly kind: 'B2C';
  readonly firstName: string | null;
  readonly lastName: string | null;
}
export interface Organization extends CustomerAccountBase {
  readonly kind: 'B2B';
  readonly legalName: string | null;
  readonly tradingName: string | null;
  readonly primaryContactId: string | null;
}
export type CustomerAccount = PrivateCustomer | Organization;
export interface CustomerPage<T> {
  readonly items: readonly T[];
  readonly limit: number;
  readonly offset: number;
  readonly hasMore: boolean;
  /** More matching rows exist, but the bounded next offset requires refining the search. */
  readonly limitReached?: boolean;
}
export interface OrganizationChildResult<T> { readonly item: T; readonly accountVersion: number }
export interface GetOrganizationChildInput { readonly organizationId: string; readonly id: string }
export interface OrganizationPage<T> extends CustomerPage<T> { readonly accountVersion: number }
export interface CustomerPaginationInput { readonly limit?: number; readonly offset?: number }
export interface SearchCustomersInput extends CustomerPaginationInput {
  readonly kind: CustomerKind;
  readonly query?: string;
  readonly status?: CustomerStatusFilter;
  readonly sort?: CustomerSort;
}
export interface GetCustomerInput { readonly kind: CustomerKind; readonly id: string }
export interface CustomerFieldsInput {
  readonly displayName: string;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly address?: CustomerAddressInput | null;
}
export interface PrivateCustomerFieldsInput extends CustomerFieldsInput {
  readonly firstName?: string | null;
  readonly lastName?: string | null;
}
export interface OrganizationFieldsInput extends CustomerFieldsInput {
  readonly legalName?: string | null;
  readonly tradingName?: string | null;
}
export interface CustomerCommandInput { readonly commandId: string }
export interface CreatePrivateCustomerInput extends CustomerCommandInput, PrivateCustomerFieldsInput { readonly allowPossibleDuplicate?: boolean }
export interface CreateOrganizationInput extends CustomerCommandInput, OrganizationFieldsInput { readonly allowPossibleDuplicate?: boolean }
export interface UpdatePrivateCustomerInput extends CustomerCommandInput, Partial<PrivateCustomerFieldsInput> { readonly id: string; readonly expectedVersion: number; readonly allowPossibleDuplicate?: boolean }
export interface UpdateOrganizationInput extends CustomerCommandInput, Partial<OrganizationFieldsInput> { readonly id: string; readonly expectedVersion: number; readonly allowPossibleDuplicate?: boolean }
export interface SetCustomerArchivedInput extends CustomerCommandInput, GetCustomerInput { readonly archived: boolean; readonly expectedVersion: number }
export interface FindCustomerDuplicatesInput {
  readonly kind: CustomerKind;
  readonly displayName: string;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly excludeAccountId?: string;
}
export type CustomerDuplicateReason = 'name' | 'phone' | 'email';
export interface CustomerDuplicateCandidate { readonly customer: CustomerSummary; readonly reasons: readonly CustomerDuplicateReason[] }
export interface CustomerDuplicates { readonly items: readonly CustomerDuplicateCandidate[]; readonly hasMore: boolean }

export interface OrganizationChildBase {
  readonly id: string;
  readonly organizationId: string;
  readonly status: CustomerStatus;
  readonly effectiveActive: boolean;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly createdBy: string;
  readonly updatedBy: string;
}
export interface OrganizationContact extends OrganizationChildBase {
  readonly unitId: string | null;
  readonly displayName: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly roleLabel: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly isPrimary: boolean;
}
export interface OrganizationalUnit extends OrganizationChildBase { readonly name: string; readonly parentId: string | null }
export interface OrganizationChildrenInput extends CustomerPaginationInput { readonly organizationId: string; readonly query?: string; readonly status?: CustomerStatusFilter }
export interface OrganizationChildCommandInput extends CustomerCommandInput { readonly organizationId: string; readonly expectedAccountVersion: number }
export interface OrganizationContactFieldsInput {
  readonly displayName: string;
  readonly firstName?: string | null;
  readonly lastName?: string | null;
  readonly roleLabel?: string | null;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly unitId?: string | null;
  /** Explicit designation; the first contact is never promoted automatically. */
  readonly isPrimary: boolean;
}
export interface CreateOrganizationContactInput extends OrganizationChildCommandInput, OrganizationContactFieldsInput {}
export interface UpdateOrganizationContactInput extends OrganizationChildCommandInput, Partial<OrganizationContactFieldsInput> { readonly id: string; readonly expectedVersion: number }
export interface OrganizationalUnitFieldsInput { readonly name: string; readonly parentId?: string | null }
export interface CreateOrganizationalUnitInput extends OrganizationChildCommandInput, OrganizationalUnitFieldsInput {}
export interface UpdateOrganizationalUnitInput extends OrganizationChildCommandInput, Partial<OrganizationalUnitFieldsInput> { readonly id: string; readonly expectedVersion: number }
export interface SetOrganizationChildArchivedInput extends OrganizationChildCommandInput { readonly id: string; readonly expectedVersion: number; readonly archived: boolean }

export type CustomerEntityType = 'account' | 'contact' | 'unit';
export type CustomerEventType = 'created' | 'updated' | 'archived' | 'restored';
export type CustomerOperation = 'create-private' | 'create-organization' | 'update-private' | 'update-organization' | 'archive-account' | 'create-contact' | 'update-contact' | 'archive-contact' | 'create-unit' | 'update-unit' | 'archive-unit';
/** Durable receipt only: it deliberately contains no historical customer payload snapshot. */
export interface CustomerMutationResult {
  readonly commandId: string;
  readonly operation: CustomerOperation;
  readonly accountId: string;
  readonly kind: CustomerKind;
  readonly number: string;
  readonly entityType: CustomerEntityType;
  readonly entityId: string;
  readonly version: number;
  readonly accountVersion: number;
  readonly replayed: boolean;
}
export interface CustomerHistoryEvent {
  readonly id: string;
  readonly accountId: string;
  readonly eventType: CustomerEventType;
  readonly entityType: CustomerEntityType;
  readonly entityId: string;
  readonly actorId: string;
  readonly actorDisplayName: string;
  readonly occurredAt: number;
  readonly previousVersion: number | null;
  readonly version: number;
  readonly accountVersion: number;
  readonly changedFields: readonly string[];
}
export interface CustomerHistoryInput extends CustomerPaginationInput { readonly kind: CustomerKind; readonly accountId: string }
export type CustomerErrorCode = AccessErrorCode | 'NOT_FOUND' | 'INVALID_RELATION' | 'ARCHIVED' | 'LIMIT_REACHED' | 'COMMAND_EXPIRED' | 'DUPLICATE_REVIEW_REQUIRED';
export type CustomerApiResponse<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: CustomerErrorCode | 'INVALID_REQUEST' };
