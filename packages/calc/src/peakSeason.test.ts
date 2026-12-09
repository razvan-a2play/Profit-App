import { describe, expect, it } from "vitest";
import { auditSku, isPeakSeason, type AmazonMeasuredRow, type RealMeasurement } from "./feeAudit";
import type { FeeTableOverride } from "./fbaFees";

// The published large-standard 4-8 oz row, low-price band (under $10), with
// its holiday peak rate - the figures Seller Central showed for SPBATH0007.
const card: FeeTableOverride = {
  regular: [
    {
      tier: "large standard",
      weightRange: "4+ to 8 oz",
      nonPeak: 3.95,
      peak: 4.21,
      lowPrice: 3.13,
      peakLowPrice: 3.39,
      weightBasis: "Greater of unit or dimensional weight",
    },
  ],
  hazmat: [],
};

// SPBATH0007: Amazon measured 4.41 x 3.35 x 3.19 in, 0.29 lb; the real box is
// 3.90 x 3.43 x 3.31 in, 0.25 lb. Both land in 4-8 oz, so there is nothing to
// recover - Amazon bills $3.51, which is the peak rate for that band.
const IN = 2.54;
const real: RealMeasurement = {
  sku: "SPBATH0007",
  lengthCm: 3.9 * IN,
  widthCm: 3.43 * IN,
  heightCm: 3.31 * IN,
  weightKg: 0.25 * 0.453592,
};
const billed: AmazonMeasuredRow = {
  sku: "SPBATH0007",
  yourPrice: 9.99,
  longestSide: 4.41,
  medianSide: 3.35,
  shortestSide: 3.19,
  unitOfDimension: "inches",
  itemPackageWeight: 0.29,
  unitOfWeight: "pounds",
  productSizeTier: "UsLargeStandardSize",
  expectedFulfillmentFee: 3.51,
};

describe("holiday peak season", () => {
  it("reports the peak surcharge as an overcharge when audited against non-peak rates", () => {
    // What the audit did before: $3.51 billed against the $3.24 non-peak rate.
    const f = auditSku(billed, real, { feeTable: card, peakSeason: false });
    expect(f.correctFee).toBe(3.24);
    expect(f.feeDeltaPerUnit).toBeCloseTo(0.27, 2);
  });

  it("finds nothing to recover once the peak rate is the reference", () => {
    const f = auditSku(billed, real, { feeTable: card, peakSeason: true });
    expect(f.correctFee).toBe(3.51);
    expect(f.feeDeltaPerUnit).toBeCloseTo(0, 2);
    expect(f.status).not.toBe("overcharge");
    expect(f.recoverablePerUnit).toBe(0);
  });

  it("knows the window Amazon publishes: 15 Oct to 14 Jan", () => {
    const at = (iso: string) => isPeakSeason(new Date(iso));
    expect(at("2026-10-14T12:00:00Z")).toBe(false);
    expect(at("2026-10-15T12:00:00Z")).toBe(true);
    expect(at("2026-11-23T12:00:00Z")).toBe(true);
    expect(at("2026-12-31T12:00:00Z")).toBe(true);
    expect(at("2027-01-14T12:00:00Z")).toBe(true);
    expect(at("2027-01-15T12:00:00Z")).toBe(false);
    expect(at("2027-07-01T12:00:00Z")).toBe(false);
  });
});
