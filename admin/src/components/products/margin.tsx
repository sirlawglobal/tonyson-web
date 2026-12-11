import { formatNaira } from '@sirlawglobal/contracts';
import { cn } from '@/lib/utils';

/** Margin as a share of the selling price, one decimal ("40%"). Needs both figures; returns null otherwise. */
export function marginPct(price: number, cost: number): number | null {
  if (!Number.isFinite(price) || !Number.isFinite(cost) || price <= 0 || cost <= 0) return null;
  return Math.round(((price - cost) / price) * 1000) / 10;
}

/** Margin in a table cell (prices in kobo): green when positive, red when the product sells for less than it costs. */
export function MarginText({ price, cost }: { price: number; cost: number }) {
  const m = marginPct(price, cost);
  if (m === null) return <span className="text-muted-foreground">—</span>;
  return <span className={cn('tabular-nums', m < 0 ? 'font-medium text-danger' : 'text-muted-foreground')}>{m}%</span>;
}

/** Live readout under the Price and Cost fields (values as typed, in naira): profit per unit and margin, with a warning below cost. */
export function MarginNote({ price, cost, hasVariants }: { price: number | undefined; cost: number | undefined; hasVariants: boolean }) {
  const m = marginPct(price ?? NaN, cost ?? NaN);
  const per = Math.round(((price ?? 0) - (cost ?? 0)) * 100);
  return (
    <div className="sm:col-span-3" aria-live="polite">
      {m === null ? (
        <p className="text-xs text-muted-foreground">Enter a price and a cost price to see the profit on each sale.</p>
      ) : m < 0 ? (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          Selling below cost: you lose {formatNaira(-per)} on each one ({m}% margin).
        </p>
      ) : (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">
          Profit <span className="font-medium tabular-nums">{formatNaira(per)}</span> on each one · margin <span className="font-medium tabular-nums">{m}%</span>
        </p>
      )}
      {hasVariants && <p className="mt-1 text-xs text-muted-foreground">Variants have no cost price of their own, so sales of a variant are not counted in profit reports.</p>}
    </div>
  );
}
