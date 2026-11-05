import Image from "next/image";

/** The canonical SVG is served locally, unchanged and without image optimization. */
export function BrandIdentity({ name, productName, compact = false }: {
  name: string;
  productName: string;
  compact?: boolean;
}) {
  return <span className="brand-identity">
    <span className="brand-symbol"><Image src="/brand/reschuhe-rs.svg" width={4096} height={4096} alt="" aria-hidden="true" unoptimized loading="eager" data-testid="brand-logo" /></span>
    {!compact && <span className="brand-caption"><span className="brand-wordmark">{name}</span><span className="brand-product">{productName}</span></span>}
  </span>;
}
