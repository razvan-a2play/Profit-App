// Cost per unit with the product mix held still. A plain cost per unit falls
// when more small, cheap-to-store products sell, whoever runs the warehouse.
// Here each SKU keeps its own cost per unit from each period, and both periods
// are weighted by this period's units:
//
//   at last year's rates  Σ (SKU's cost per unit then × units sold now) ÷ units now
//   actual                Σ (SKU's cost now) ÷ units now
//
// so the gap between them is the change in how each product was run, not in
// which products sold. Costs are the ones Amazon itemises per SKU: FBA
// storage, AWD storage, and AWD processing and transport. Only month pairs
// where both sides have those bills count, and only SKUs that sold in both.

import type { InventorySkuRow } from "./inventory";

export interface MixAdjustedCost {
  /** This period's cost per unit, on the SKUs both periods sold. */
  current: number;
  /** The same units at each SKU's cost per unit from the comparison period. */
  atBaseRates: number;
  /** current − atBaseRates, over this period's units: negative is a saving. */
  difference: number;
  units: number;
  skus: number;
  /** Months of this period compared, and the comparison months they were set against. */
  months: string[];
  baseMonths: string[];
}

/** SKUs below this many units in a period have too few to give a cost per unit. */
export const MIX_MIN_UNITS = 50;

const cost = (r: InventorySkuRow) => (r.fbaStorage ?? 0) + (r.awdStorage ?? 0) + r.awdProcessing + r.awdTransport;

export function mixAdjustedCost(rows: InventorySkuRow[], months: string[], baseMonths: string[]): MixAdjustedCost | null {
  const byMonth = new Map<string, InventorySkuRow[]>();
  for (const r of rows) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
  // A month counts once both its FBA and AWD storage bills are itemised.
  const billed = (m: string) => {
    const rs = byMonth.get(m) ?? [];
    return rs.some((r) => r.fbaStorage != null) && rs.some((r) => r.awdStorage != null);
  };
  const pairs = months.map((m, i) => [m, baseMonths[i]] as const).filter(([a, b]) => b != null && billed(a) && billed(b));
  if (!pairs.length) return null;

  const sum = (ms: string[]) => {
    const out = new Map<string, { units: number; cost: number }>();
    for (const m of ms)
      for (const r of byMonth.get(m) ?? []) {
        const s = out.get(r.sku) ?? { units: 0, cost: 0 };
        s.units += r.unitsSold;
        s.cost += cost(r);
        out.set(r.sku, s);
      }
    return out;
  };
  const now = sum(pairs.map(([a]) => a));
  const then = sum(pairs.map(([, b]) => b));

  let units = 0;
  let actual = 0;
  let atBase = 0;
  let skus = 0;
  for (const [sku, n] of now) {
    const t = then.get(sku);
    if (!t || n.units < MIX_MIN_UNITS || t.units < MIX_MIN_UNITS) continue;
    units += n.units;
    actual += n.cost;
    atBase += (t.cost / t.units) * n.units;
    skus += 1;
  }
  if (!units) return null;
  return {
    current: actual / units,
    atBaseRates: atBase / units,
    difference: actual - atBase,
    units,
    skus,
    months: pairs.map(([a]) => a),
    baseMonths: pairs.map(([, b]) => b),
  };
}
