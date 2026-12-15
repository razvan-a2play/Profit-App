import { storageCostsMonth } from "./storageCosts";

/**
 * Units sold per SKU over a year at the last 90 days' pace (lowercased SKU),
 * from Amazon's inventory planning report via the cached storage month. Empty
 * if it can't be read - callers then show per-unit figures only.
 */
export async function fetchAnnualUnits(): Promise<Record<string, number>> {
  try {
    const timeout = new Promise<never>((_, no) => setTimeout(() => no(new Error("timed out")), 30_000).unref?.());
    const costs = await Promise.race([storageCostsMonth(), timeout]);
    const out: Record<string, number> = {};
    for (const p of costs.planning ?? []) {
      if (p.sku && p.units_shipped_t90 != null) {
        out[String(p.sku).trim().toLowerCase()] = Math.round((p.units_shipped_t90 * 365) / 90);
      }
    }
    return out;
  } catch {
    return {};
  }
}
