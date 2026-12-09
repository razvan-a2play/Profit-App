import { describe, expect, it } from "vitest";
import { auditFeeReport, auditPricingsForReport, auditPricingAt, correctFulfilmentFee } from "./auditPricing";
import { auditSku, type AmazonMeasuredRow, type RealMeasurement } from "./feeAudit";

const IN = 2.54;
const d = (iso: string) => new Date(iso + "T12:00:00Z");

// SPBATH0007: Amazon's measurement is a little larger than the real box, and
// it bills $3.51 - the 2026 peak rate for large standard 4-8 oz under $10.
const real: RealMeasurement = {
  sku: "SPBATH0007",
  lengthCm: 3.9 * IN,
  widthCm: 3.43 * IN,
  heightCm: 3.31 * IN,
  weightKg: 0.25 * 0.453592,
};
const peakBilled: AmazonMeasuredRow = {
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

describe("which rates a fee report is audited against", () => {
  it("takes the season and schedule from the report's date, not today's", () => {
    expect(auditPricingAt(d("2026-12-08"))).toMatchObject({ scheduleId: "us-2026", peakSeason: true });
    expect(auditPricingAt(d("2027-01-20"))).toMatchObject({ scheduleId: "us-2027", peakSeason: false });
  });

  it("is unambiguous away from a rate change", () => {
    expect(auditPricingsForReport(d("2026-12-08"))).toHaveLength(1);
    expect(auditPricingsForReport(d("2027-01-20"))).toHaveLength(1);
  });

  it("checks both sides within three days of the peak starting, the peak ending, or a new schedule", () => {
    const oct = auditPricingsForReport(d("2026-10-16"));
    expect(oct.map((p) => p.peakSeason)).toEqual([true, false]);
    const jan = auditPricingsForReport(d("2027-01-16"));
    expect(jan.map((p) => [p.scheduleId, p.peakSeason])).toEqual([
      ["us-2027", false],
      ["us-2026", true],
    ]);
  });

  it("marks 2027 peak rates as estimates", () => {
    expect(auditPricingAt(d("2027-11-01")).peakEstimated).toBe(true);
    expect(auditPricingAt(d("2026-11-01")).peakEstimated).toBe(false);
  });
});

describe("auditFeeReport", () => {
  it("doesn't report a still-peak fee as an overcharge on a report from just after the peak ends", () => {
    // Report produced 15 Jan 2027, Amazon still showing 14 Jan's peak fee.
    // Against 15 Jan's non-peak 2027 rate alone, the peak premium looks like
    // money owed; checked against both, it is not.
    const nonPeakOnly = auditSku(peakBilled, real, auditPricingAt(d("2027-01-15")).options);
    expect(nonPeakOnly.feeDeltaPerUnit).toBeGreaterThan(0.1);

    const r = auditFeeReport([peakBilled], [real], d("2027-01-15"));
    expect(r.alsoChecked?.peakSeason).toBe(true);
    const f = r.findings[0];
    expect(f.status).not.toBe("overcharge");
    expect(f.recoverablePerUnit).toBe(0);
    expect(r.summary.overcharges).toBe(0);
  });

  it("audits a peak-season report against peak rates", () => {
    const r = auditFeeReport([peakBilled], [real], d("2026-12-08"));
    expect(r.pricing.peakSeason).toBe(true);
    expect(r.alsoChecked).toBeNull();
    expect(r.findings[0].feeDeltaPerUnit).toBeCloseTo(0, 2);
  });
});

describe("a bigger size tier on its own", () => {
  it("is not an overcharge when Amazon isn't charging more than the correct fee", () => {
    // Amazon calls it large standard but bills below the small-standard fee.
    const small: RealMeasurement = {
      sku: "TINY",
      lengthCm: 6 * IN,
      widthCm: 4 * IN,
      heightCm: 0.5 * IN,
      weightKg: 0.1 * 0.453592,
    };
    const f = auditSku(
      {
        sku: "TINY",
        yourPrice: 20,
        longestSide: 6,
        medianSide: 4,
        shortestSide: 1,
        unitOfDimension: "inches",
        itemPackageWeight: 0.1,
        unitOfWeight: "pounds",
        productSizeTier: "UsLargeStandardSize",
        expectedFulfillmentFee: 1.0,
      },
      small,
      auditPricingAt(d("2026-06-01")).options,
    );
    expect(f.tierInflated).toBe(true);
    expect(f.status).not.toBe("overcharge");
    expect(f.recoverablePerUnit).toBe(0);
  });
});

describe("correctFulfilmentFee", () => {
  it("gives the same fee the audit uses as its reference", () => {
    const p = auditPricingAt(d("2026-12-08"));
    const viaAudit = auditSku(peakBilled, real, p.options).correctFee;
    expect(correctFulfilmentFee(real, 9.99, p).fee).toBe(viaAudit);
    expect(correctFulfilmentFee(real, 9.99, p).fee).toBe(3.51);
  });
});
