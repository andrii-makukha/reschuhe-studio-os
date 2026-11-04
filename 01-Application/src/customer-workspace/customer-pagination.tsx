"use client";
import { Button } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import { formatNumber } from "@/localization/formatting";
import type { CustomerPage } from "./customer-contract";
export function CustomerPagination({ page, onChange, disabled = false }: { page: CustomerPage<unknown>; onChange: (offset: number) => void; disabled?: boolean }) {
  const { messages, locale } = useLocalization();
  if (page.offset === 0 && !page.hasMore && !page.limitReached) return null;
  return <><div className="customer-pagination"><Button variant="secondary" disabled={disabled || page.offset === 0} onClick={() => onChange(Math.max(0, page.offset - page.limit))}>{messages.customerPreviousPage}</Button><span>{messages.customerPage} {formatNumber(Math.floor(page.offset / page.limit) + 1, locale)}</span><Button variant="secondary" disabled={disabled || !page.hasMore} onClick={() => onChange(page.offset + page.limit)}>{messages.customerNextPage}</Button></div>{'limitReached' in page && page.limitReached === true && <p className="field-help" role="status">{messages.customerLimitReached}</p>}</>;
}
