import { describe, expect, it } from "vitest";
import {
  CA_2026,
  CA_2027,
  caScheduleFor,
  caStorageCost,
  calculateCaReferralFee,
  computeAmazonCaFees,
} from "./canadaFees";
import { US_2026, US_2027 } from "./feeSchedules";

const unit = (length: number, width: number, height: number, weight: number, price = 29.99) => ({
  length,
  width,
  height,
  weight,
  sellingPriceCad: price,
  category: "toys and games",
  sippEligibleOverride: false,
});

describe("Amazon.ca FBA, Amazon's own 2027 examples (G201112670)", () => {
  it("DVD: small standard, first 100 g, CAD 4.53", () => {
    const f = computeAmazonCaFees(unit(19.4, 13.8, 1.6, 0.081), CA_2027, "ca-fba");
    expect(f.tier).toBe("Small standard");
    expect(f.fulfillmentNonPeak).toBe(4.53);
  });
  it("board game: dimensional weight 1,080 g prices at 1,100 g, CAD 8.71", () => {
    const f = computeAmazonCaFees(unit(30, 30, 6, 0.9), CA_2027, "ca-fba");
    expect(f.tier).toBe("Large standard");
    expect(f.shippingWeightLabel).toBe("1.1 kg");
    expect(f.fulfillmentNonPeak).toBe(8.71);
  });
  it("glass jars: 2.63 kg rounds to 2.7 kg, CAD 10.47 + 12 x 0.09 = 11.55", () => {
    const f = computeAmazonCaFees(unit(35, 25, 15, 2.0), CA_2027, "ca-fba");
    expect(f.fulfillmentNonPeak).toBe(11.55);
  });
  it("yoga mat: small bulky, 10 kg, CAD 15.66 + 19 x 0.48 = 24.78", () => {
    const f = computeAmazonCaFees(unit(80, 25, 25, 1.5), CA_2027, "ca-fba");
    expect(f.tier).toBe("Small bulky");
    expect(f.storageClass).toBe("oversize");
    expect(f.fulfillmentNonPeak).toBe(24.78);
  });
  it("television: extra-large 30+ to 68 kg, 44.5 kg, CAD 136.23", () => {
    const f = computeAmazonCaFees(unit(152.4, 97.8, 12.1, 44.23), CA_2027, "ca-fba");
    expect(f.tier).toBe("Extra-large 30+ to 68 kg");
    expect(f.fulfillmentNonPeak).toBe(136.23);
  });
});

describe("Amazon.ca FBA, 2026 card", () => {
  it("mobile case (dimensional weight page): 2.4 cm thick is standard, 222 g -> 300 g band, CAD 6.36 / peak 6.74", () => {
    const f = computeAmazonCaFees(unit(20.6, 19.9, 2.4, 0.222), CA_2026, "ca-fba");
    expect(f.tier).toBe("Standard");
    expect(f.fulfillmentNonPeak).toBe(6.36);
    expect(f.fulfillmentPeak).toBe(6.74);
    expect(f.peakEstimate).toBeNull();
  });
  it("standard over 1.5 kg: CAD 10.32 + 0.09 per 100 g", () => {
    // 2.0 kg unit, small box: 2,000 g -> 5 steps above 1,500 g.
    const f = computeAmazonCaFees(unit(30, 20, 10, 2.0), CA_2026, "ca-fba");
    expect(f.fulfillmentNonPeak).toBe(10.77);
    expect(f.fulfillmentPeak).toBe(11.45);
  });
  it("adds the 3.5% fuel surcharge, rounded to the cent", () => {
    const f = computeAmazonCaFees(unit(30, 30, 6, 0.9), CA_2027, "ca-fba");
    expect(f.surchargeNonPeak).toBe(0.3);
    expect(f.fbaNonPeak).toBeCloseTo(9.01, 10);
  });
});

describe("Low-price FBA (under CAD 14)", () => {
  it("is CAD 0.80 less, matching Amazon's 2027 low-price card (3.73)", () => {
    const f = computeAmazonCaFees(unit(19.4, 13.8, 1.6, 0.081, 12.99), CA_2027, "ca-fba");
    expect(f.lowPrice).toBe(true);
    expect(f.fulfillmentNonPeak).toBe(3.73);
  });
  it("CAD 14.00 exactly pays the standard rate", () => {
    const f = computeAmazonCaFees(unit(19.4, 13.8, 1.6, 0.081, 14), CA_2027, "ca-fba");
    expect(f.lowPrice).toBe(false);
    expect(f.fulfillmentNonPeak).toBe(4.53);
  });
});

describe("2027 holiday peak is estimated", () => {
  it("2027 rate + the 2026 peak premium of the same band", () => {
    const f = computeAmazonCaFees(unit(30, 30, 6, 0.9), CA_2027, "ca-fba");
    // 2026 standard 1,000-1,100 g: 8.58 -> 9.10, premium 0.52.
    expect(f.fulfillmentPeak).toBe(9.23);
    expect(f.peakEstimate).toMatch(/estimated/);
  });
});

describe("SIPP (Amazon.ca)", () => {
  it("takes the band's discount off a certified unit", () => {
    const f = computeAmazonCaFees({ ...unit(30, 30, 6, 0.9), sippEligibleOverride: true }, CA_2027, "ca-fba");
    expect(f.sippCertified).toBe(true);
    expect(f.sippDiscount).toBe(0.16);
  });
});

describe("Remote Fulfillment, US -> Canada (G57UH6FFZUJ5DX3W)", () => {
  it("small standard, 7 oz: CAD 8.69 / peak 9.21 in 2026, 9.44 in 2027", () => {
    const f26 = computeAmazonCaFees(unit(20, 15, 1.5, 0.2), CA_2026, "remote");
    expect(f26.tier).toBe("Small standard");
    expect(f26.fulfillmentNonPeak).toBe(8.69);
    expect(f26.fulfillmentPeak).toBe(9.21);
    const f27 = computeAmazonCaFees(unit(20, 15, 1.5, 0.2), CA_2027, "remote");
    expect(f27.fulfillmentNonPeak).toBe(9.44);
  });
  it("large standard over 3 lb: CAD 15.61 + 0.11 per 4 oz on dimensional weight", () => {
    // 40 x 30 x 15 cm: 7.90 lb dimensional -> 20 intervals above 3 lb.
    const f = computeAmazonCaFees(unit(40, 30, 15, 2.0), CA_2026, "remote");
    expect(f.tier).toBe("Large standard");
    expect(f.fulfillmentNonPeak).toBe(17.81);
  });
  it("has no low-price rate or SIPP discount", () => {
    const f = computeAmazonCaFees({ ...unit(20, 15, 1.5, 0.2, 9.99), sippEligibleOverride: true }, CA_2026, "remote");
    expect(f.lowPrice).toBe(false);
    expect(f.sippDiscount).toBe(0);
    expect(f.fulfillmentNonPeak).toBe(8.69);
  });
});

describe("Amazon.ca referral fees (G200336920)", () => {
  it("Toys and Games 15%, minimum CAD 0.40", () => {
    expect(calculateCaReferralFee("toys and games", 29.99).fee).toBeCloseTo(4.4985, 6);
    expect(calculateCaReferralFee("toys and games", 2).fee).toBe(0.4);
  });
  it("Electronic Accessories: 15% up to CAD 100, 8% on the rest", () => {
    expect(calculateCaReferralFee("electronics accessories", 150).fee).toBeCloseTo(19, 6);
  });
  it("Clothing: 10% under CAD 20, 17% from CAD 20", () => {
    expect(calculateCaReferralFee("clothing and accessories", 19.99).fee).toBeCloseTo(1.999, 6);
    expect(calculateCaReferralFee("clothing and accessories", 20).fee).toBeCloseTo(3.4, 6);
  });
  it("Baby: 8% at CAD 15 or less", () => {
    expect(calculateCaReferralFee("baby products", 15).fee).toBeCloseTo(1.2, 6);
  });
});

describe("Amazon.ca storage", () => {
  it("standard: (40 x 9 + 77 x 3) / 12 = CAD 49.25 per m3 per month", () => {
    expect(caStorageCost(0.01, 1, CA_2026, "standard")).toBeCloseTo(0.4925, 10);
  });
  it("2026: the aged surcharge starts in the 7th month", () => {
    expect(caStorageCost(0.01, 7, CA_2026, "standard")).toBeCloseTo(0.01 * (49.25 * 7 + 24), 10);
  });
  it("2027: unified fee, 181+ days at CAD 147 base for standard", () => {
    expect(caStorageCost(0.01, 7, CA_2027, "standard")).toBeCloseTo(0.01 * (49.25 * 7 + 107), 10);
  });
});

describe("schedule pairing", () => {
  it("follows the US picker", () => {
    expect(caScheduleFor(US_2026)).toBe(CA_2026);
    expect(caScheduleFor(US_2027)).toBe(CA_2027);
  });
});
