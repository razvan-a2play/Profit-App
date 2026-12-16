import { describe, expect, it } from "vitest";
import { US_2026 } from "@platform/calc";
import { computeMetrics } from "./dashboard-calc";
import { fbaStorageAvgFee, regularFbaStorageAvgFee } from "./fba-storage";
import type { Product } from "@/types/product";

const product = (over: Partial<Product> = {}): Product =>
  ({
    length: 30,
    width: 20,
    height: 6,
    weight: 0.45,
    category: "toys and games",
    sellingPrice: 24.99,
    storageMonths: 3,
    cbmCost: 240,
    amazonFBAAVGFee: 1.185,
    amazonFBAStorageFeeNonPeak: 0.78,
    amazonFBAStorageFeePeak: 2.4,
    hazmatStorageFeeNonPeak: 0.99,
    hazmatStorageFeePeak: 3.63,
    hazmatOversizeStorageFeeNonPeak: 0.78,
    hazmatOversizeStorageFeePeak: 2.43,
    ...over,
  }) as Product;

describe("fbaStorageAvgFee", () => {
  it("regular products pay the regular rate", () => {
    expect(fbaStorageAvgFee(product())).toBeCloseTo(1.185, 6);
  });

  it("dangerous goods pay the hazmat standard rate", () => {
    expect(fbaStorageAvgFee(product({ hazmat: true }))).toBeCloseTo(1.65, 6);
    expect(regularFbaStorageAvgFee(product({ hazmat: true }))).toBeCloseTo(1.185, 6);
  });

  it("oversize dangerous goods pay the hazmat oversize rate, by size or by weight", () => {
    expect(fbaStorageAvgFee(product({ hazmat: true, length: 60 }))).toBeCloseTo(1.1925, 6);
    expect(fbaStorageAvgFee(product({ hazmat: true, weight: 10 }))).toBeCloseTo(1.1925, 6);
  });
});

describe("dashboard storage", () => {
  it("charges a hazmat product the hazmat storage rate in its costs and profit", () => {
    const regular = computeMetrics(product(), 24.99, 10, US_2026);
    const hazmat = computeMetrics(product({ hazmat: true }), 24.99, 10, US_2026);
    // Storage is charged on the unit's share of the carton, 3 months.
    const extraStorage = regular.cbmPerUnit * 35.3147 * (1.65 - 1.185) * 3;
    expect(extraStorage).toBeGreaterThan(0.17);
    expect(Math.abs(hazmat.shippingStorage - regular.shippingStorage - extraStorage)).toBeLessThan(0.011);
    const extraFee = hazmat.fbaFee - regular.fbaFee;
    expect(Math.abs(regular.netProfit - hazmat.netProfit - extraFee - extraStorage)).toBeLessThan(0.021);
  });
});
