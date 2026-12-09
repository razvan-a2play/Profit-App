import { describe, expect, it } from "vitest";
import { US_2027 } from "@platform/calc";
import { computeCanadaPnl, DEFAULT_CAD_PER_USD } from "./canada-pnl";
import type { Product } from "@/types/product";

const product = (over: Partial<Product> = {}): Product =>
  ({
    length: 30,
    width: 30,
    height: 6,
    weight: 0.9,
    category: "toys and games",
    sippEligibleOverride: false,
    storageMonths: 1,
    cadPerUsd: 1.4,
    caFreightPerCbm: 220,
    ...over,
  }) as Product;

const base = {
  schedule: US_2027,
  priceCad: 39.99,
  tacosPercent: 10,
  factoryUsd: 5,
  cbmPerUnit: 0.0054,
  usShippingStorageUsd: 1.5,
  returnsPercent: 5,
};

describe("computeCanadaPnl", () => {
  it("stocked in Canada: CAD fees, US$ costs converted, profit in both", () => {
    const p = computeCanadaPnl({ ...base, product: product() });
    // FBA 8.71 / est. peak 9.23, + 3.5% -> 9.01 / 9.55, weighted 9.145; referral 15%.
    expect(p.fees.fbaWeighted).toBeCloseTo(9.145, 6);
    expect(p.amazonFeesCad).toBeCloseTo(9.145 + 5.9985, 6);
    expect(p.factoryCad).toBeCloseTo(7, 6);
    expect(p.freightCad).toBeCloseTo(0.0054 * 220 * 1.4, 6);
    expect(p.storageCad).toBeCloseTo(0.0054 * 49.25, 6);
    expect(p.marketingCad).toBeCloseTo(3.999, 6);
    expect(p.returnsCad).toBeCloseTo(0.05 * (7 + 1.66320 + 0.26595 + 1.1997 + 9.145), 6);
    expect(p.totalCostCad).toBeCloseTo(29.0353425, 6);
    expect(p.profitCad).toBeCloseTo(10.9546575, 6);
    expect(p.profitUsd).toBeCloseTo(10.9546575 / 1.4, 6);
    expect(p.marginPercent).toBeCloseTo((10.9546575 / 39.99) * 100, 6);
  });

  it("Remote Fulfillment: US freight + storage converted, no Canadian storage", () => {
    const p = computeCanadaPnl({ ...base, product: product({ caFulfillment: "remote" }) });
    expect(p.fulfillment).toBe("remote");
    expect(p.freightCad).toBeCloseTo(2.1, 6);
    expect(p.storageCad).toBe(0);
    expect(p.fees.tier).toBe("Large standard");
  });

  it("falls back to the default exchange rate when none is set", () => {
    const p = computeCanadaPnl({ ...base, product: product({ cadPerUsd: undefined }) });
    expect(p.cadPerUsd).toBe(DEFAULT_CAD_PER_USD);
  });

  it("no price: no referral fee, no margin", () => {
    const p = computeCanadaPnl({ ...base, priceCad: 0, product: product() });
    expect(p.fees.referralFee).toBe(0);
    expect(p.marginPercent).toBe(0);
  });
});
