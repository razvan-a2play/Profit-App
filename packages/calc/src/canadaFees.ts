// Amazon.ca fees for the P&L calculator, in Canadian dollars.
//
// A unit reaches an Amazon.ca customer one of two ways, chosen per product:
//  - "ca-fba": stocked in Amazon's Canadian fulfilment centres. Priced from
//    Amazon.ca's own rate card: metric size tiers, grams, CAD.
//  - "remote": stays in US fulfilment centres and Amazon ships it across the
//    border (Remote Fulfillment with FBA). US size tiers and weight bands
//    (inches, pounds, dimensional weight / 139), priced in CAD.
// Both pay the 3.5% fuel and logistics surcharge (from Apr 17, 2026) on the
// fulfilment fee and the Amazon.ca referral fee.
//
// Sources, Seller Central Canada, read 2026-12-09:
//   FBA fulfilment fees for Amazon orders        G201112670 (2026 + 2027 cards, SIPP)
//   Low-price FBA fees                           GJTAVU7P2W2VE8Q9 (under CAD 14: CAD 0.80 off)
//   Product size tiers / dimensional weight      G201105770, G59RXFJCSKH9E9PK (L x W x H cm / 5000)
//   Remote Fulfilment with FBA fees              G57UH6FFZUJ5DX3W
//   Selling on Amazon fee schedule (referral)    G200336920
//   Inventory storage / unified monthly storage  G200612770, GVZX6EAEL2KZ3SGA

import {
  calculateFBATierAndFee,
  checkSippEligibility,
  type FbaFeeRow,
  type FeeTableOverride,
} from "./fbaFees";
import { US_2026, US_2027, type FeeSchedule } from "./feeSchedules";

export type CaFulfillment = "ca-fba" | "remote";

export const CA_FULFILLMENT_LABEL: Record<CaFulfillment, string> = {
  "ca-fba": "Stocked in Canada (Amazon.ca FBA)",
  remote: "Ships from the US (Remote Fulfillment)",
};

/** Amazon.ca charges the Low-Price FBA rate below this price (CAD). */
export const CA_LOW_PRICE_LIMIT = 14;
/** Low-Price FBA rates are this much below the standard rate, every tier. */
export const CA_LOW_PRICE_DISCOUNT = 0.8;
/** Months at holiday-peak rates (Oct 15 - Jan 14), as for the US. */
const PEAK_MONTHS = 3;

const r2 = (n: number) => Math.round(n * 100) / 100;
const weighted = (nonPeak: number, peak: number) => (nonPeak * (12 - PEAK_MONTHS) + peak * PEAK_MONTHS) / 12;

// ---------------------------------------------------------------------------
// Amazon.ca FBA (stock in Canada)
// ---------------------------------------------------------------------------

/** [up to grams, non-peak, peak] */
type CaBand = readonly [number, number, number];

interface CaOver {
  /** Base rate covers shipping weight up to here. */
  aboveGrams: number;
  base: number;
  basePeak: number;
  perStep: number;
  stepGrams: number;
}

interface CaTierRates {
  /** Display name, e.g. "Large standard". */
  tier: string;
  /** Storage rate class: Amazon.ca bills small + large standard as "standard". */
  storage: "standard" | "oversize";
  /** Shipping weight is rounded up to this many grams before pricing. */
  roundGrams: number;
  bands: ReadonlyArray<CaBand>;
  over?: CaOver;
  /** SIPP discount per certified unit: by band [up to grams, discount], or flat. */
  sipp?: ReadonlyArray<readonly [number, number]> | number;
}

interface CaSizeTier {
  rates: CaTierRates;
  /** Unit weight bounds, kg: tier applies when minExclusive < unit <= max. */
  maxUnitKg: number | null;
  minUnitKgExclusive?: number;
  maxLongestCm: number | null;
  maxMedianCm: number | null;
  maxShortestCm: number | null;
  maxLengthGirthCm: number | null;
}

const SIPP_SMALL: ReadonlyArray<readonly [number, number]> = [
  [100, 0.05], [200, 0.06], [300, 0.07], [400, 0.08], [500, 0.08],
];
const SIPP_LARGE: ReadonlyArray<readonly [number, number]> = [
  [100, 0.05], [200, 0.05], [300, 0.09], [400, 0.1], [500, 0.11], [600, 0.12], [700, 0.12],
  [800, 0.13], [900, 0.14], [1000, 0.15], [1100, 0.16], [1200, 0.18], [1300, 0.19],
  [1400, 0.2], [1500, 0.21], [9000, 0.33],
];

// 2026 card (Jan 15, 2026 - Jan 14, 2027): envelope / standard / oversize.
const CA26_ENVELOPE: CaTierRates = {
  tier: "Envelope",
  storage: "standard",
  roundGrams: 100,
  bands: [[100, 4.46, 4.73], [200, 4.71, 4.99], [300, 5.01, 5.31], [400, 5.28, 5.6], [500, 5.62, 5.95]],
  sipp: SIPP_SMALL,
};
const CA26_STANDARD: CaTierRates = {
  tier: "Standard",
  storage: "standard",
  roundGrams: 100,
  bands: [
    [100, 5.92, 6.28], [200, 6.12, 6.49], [300, 6.36, 6.74], [400, 6.73, 7.13], [500, 7.23, 7.65],
    [600, 7.4, 7.84], [700, 7.71, 8.17], [800, 7.95, 8.43], [900, 8.25, 8.74], [1000, 8.49, 8.99],
    [1100, 8.58, 9.1], [1200, 8.84, 9.37], [1300, 9.04, 9.58], [1400, 9.29, 9.85], [1500, 9.6, 10.17],
  ],
  over: { aboveGrams: 1500, base: 10.32, basePeak: 11.0, perStep: 0.09, stepGrams: 100 },
  sipp: SIPP_LARGE,
};
const oversize26 = (tier: string, base: number, basePeak: number, perStep: number, sipp?: number): CaTierRates => ({
  tier,
  storage: "oversize",
  roundGrams: 500,
  bands: [],
  over: { aboveGrams: 500, base, basePeak, perStep, stepGrams: 500 },
  sipp,
});
const CA26_SMALL_OVERSIZE = oversize26("Small oversize", 15.43, 16.77, 0.46, 1.68);
const CA26_MEDIUM_OVERSIZE = oversize26("Medium oversize", 37.78, 41.64, 0.52);
const CA26_LARGE_OVERSIZE = oversize26("Large oversize", 82.2, 89.59, 0.58);
const CA26_SPECIAL_OVERSIZE = oversize26("Special oversize", 150.78, 166.85, 0.58);

const CA_2026_TIERS: ReadonlyArray<CaSizeTier> = [
  { rates: CA26_ENVELOPE, maxUnitKg: 0.5, maxLongestCm: 38, maxMedianCm: 27, maxShortestCm: 2, maxLengthGirthCm: null },
  { rates: CA26_STANDARD, maxUnitKg: 9, maxLongestCm: 45, maxMedianCm: 35, maxShortestCm: 20, maxLengthGirthCm: null },
  { rates: CA26_SMALL_OVERSIZE, maxUnitKg: 32, maxLongestCm: 152, maxMedianCm: 76, maxShortestCm: null, maxLengthGirthCm: 330 },
  { rates: CA26_MEDIUM_OVERSIZE, maxUnitKg: 68, maxLongestCm: 270, maxMedianCm: null, maxShortestCm: null, maxLengthGirthCm: 330 },
  { rates: CA26_LARGE_OVERSIZE, maxUnitKg: 68, maxLongestCm: 270, maxMedianCm: null, maxShortestCm: null, maxLengthGirthCm: 419 },
  { rates: CA26_SPECIAL_OVERSIZE, maxUnitKg: null, maxLongestCm: null, maxMedianCm: null, maxShortestCm: null, maxLengthGirthCm: null },
];

/**
 * Amazon.ca has published only non-holiday 2027 rates. Peak is estimated as
 * the 2027 rate plus the 2026 peak premium of the matching 2026 tier and band.
 */
function estimatePeak2027(
  tier: string,
  storage: CaTierRates["storage"],
  roundGrams: number,
  nonPeakBands: ReadonlyArray<readonly [number, number]>,
  over: Omit<CaOver, "basePeak"> | undefined,
  source: CaTierRates,
  sipp?: CaTierRates["sipp"],
): CaTierRates {
  return {
    tier,
    storage,
    roundGrams,
    bands: nonPeakBands.map(([max, np], i) => {
      const src = source.bands[i];
      return [max, np, src ? r2(np + src[2] - src[1]) : np] as const;
    }),
    over: over
      ? { ...over, basePeak: r2(over.base + (source.over ? source.over.basePeak - source.over.base : 0)) }
      : undefined,
    sipp,
  };
}

const CA27_SMALL_STANDARD = estimatePeak2027(
  "Small standard",
  "standard",
  100,
  [[100, 4.53], [200, 4.78], [300, 5.09], [400, 5.36], [500, 5.7]],
  undefined,
  CA26_ENVELOPE,
  SIPP_SMALL,
);
const CA27_LARGE_STANDARD = estimatePeak2027(
  "Large standard",
  "standard",
  100,
  [
    [100, 6.01], [200, 6.21], [300, 6.46], [400, 6.83], [500, 7.34], [600, 7.51], [700, 7.83],
    [800, 8.07], [900, 8.37], [1000, 8.62], [1100, 8.71], [1200, 8.97], [1300, 9.18], [1400, 9.43], [1500, 9.74],
  ],
  { aboveGrams: 1500, base: 10.47, perStep: 0.09, stepGrams: 100 },
  CA26_STANDARD,
  SIPP_LARGE,
);
const over27 = (base: number) => ({ aboveGrams: 500, base, perStep: 0.48, stepGrams: 500 });
const CA27_SMALL_BULKY = estimatePeak2027("Small bulky", "oversize", 500, [], over27(15.66), CA26_SMALL_OVERSIZE, 1.68);
const CA27_LARGE_BULKY = estimatePeak2027("Large bulky", "oversize", 500, [], over27(19.6), CA26_SMALL_OVERSIZE, 1.68);
const xl27 = (base: number) => ({ aboveGrams: 500, base, perStep: 0.6, stepGrams: 500 });
const CA27_XL_30 = estimatePeak2027("Extra-large 0 to 30 kg", "oversize", 500, [], xl27(38.35), CA26_MEDIUM_OVERSIZE);
const CA27_XL_68 = estimatePeak2027("Extra-large 30+ to 68 kg", "oversize", 500, [], xl27(83.43), CA26_LARGE_OVERSIZE);
const CA27_XL_HEAVY = estimatePeak2027("Extra-large 68+ kg", "oversize", 500, [], xl27(153.04), CA26_SPECIAL_OVERSIZE);

const CA_2027_TIERS: ReadonlyArray<CaSizeTier> = [
  { rates: CA27_SMALL_STANDARD, maxUnitKg: 0.5, maxLongestCm: 38, maxMedianCm: 27, maxShortestCm: 2, maxLengthGirthCm: null },
  { rates: CA27_LARGE_STANDARD, maxUnitKg: 9, maxLongestCm: 45, maxMedianCm: 35, maxShortestCm: 20, maxLengthGirthCm: null },
  { rates: CA27_SMALL_BULKY, maxUnitKg: 23, maxLongestCm: 95, maxMedianCm: 70, maxShortestCm: 50, maxLengthGirthCm: 330 },
  { rates: CA27_LARGE_BULKY, maxUnitKg: 23, maxLongestCm: 150, maxMedianCm: 85, maxShortestCm: 85, maxLengthGirthCm: 330 },
  { rates: CA27_XL_30, maxUnitKg: 30, maxLongestCm: 245, maxMedianCm: null, maxShortestCm: null, maxLengthGirthCm: null },
  { rates: CA27_XL_68, maxUnitKg: 68, minUnitKgExclusive: 30, maxLongestCm: 245, maxMedianCm: null, maxShortestCm: null, maxLengthGirthCm: null },
  { rates: CA27_XL_HEAVY, maxUnitKg: null, maxLongestCm: null, maxMedianCm: null, maxShortestCm: null, maxLengthGirthCm: null },
];

// ---------------------------------------------------------------------------
// Remote Fulfillment with FBA, US -> Canada (CAD, US size tiers)
// ---------------------------------------------------------------------------

const UNIT = "Unit weight";
const GREATER = "Greater of unit or dimensional weight";

const remoteBands = (
  tier: string,
  basis: string,
  bands: ReadonlyArray<readonly [string, number, number]>,
): FbaFeeRow[] => bands.map(([weightRange, nonPeak, peak]) => ({ tier, weightRange, weightBasis: basis, nonPeak, peak }));

const remoteFormula = (
  tier: string,
  weightRange: string,
  nonPeak: number,
  peak: number,
  perInterval: number,
  intervalLb: number,
  aboveLb: number,
): FbaFeeRow => ({
  tier,
  weightRange,
  weightBasis: GREATER,
  nonPeak,
  peak,
  surchargePerInterval: perInterval,
  surchargeIntervalLb: intervalLb,
  surchargeAboveLb: aboveLb,
});

const SMALL_STANDARD_BANDS = [
  "2 oz or less", "2+ to 4 oz", "4+ to 6 oz", "6+ to 8 oz", "8+ to 10 oz", "10+ to 12 oz", "12+ to 14 oz", "14+ to 16 oz",
];
const LARGE_STANDARD_BANDS = [
  "4 oz or less", "4+ to 8 oz", "8+ to 12 oz", "12+ to 16 oz", "1+ to 1.25 lb", "1.25+ to 1.5 lb",
  "1.5+ to 1.75 lb", "1.75+ to 2 lb", "2+ to 2.25 lb", "2.25+ to 2.5 lb", "2.5+ to 2.75 lb", "2.75+ to 3 lb",
];
const zipBands = (names: string[], nonPeak: number[], peak: number[]) =>
  names.map((n, i) => [n, nonPeak[i], peak[i]] as const);

const REMOTE_2026_SMALL_NP = [8.21, 8.38, 8.55, 8.69, 8.83, 8.97, 9.11, 9.29];
const REMOTE_2026_SMALL_PK = [8.7, 8.88, 9.05, 9.21, 9.36, 9.51, 9.67, 9.87];
const REMOTE_2026_LARGE_NP = [9.46, 9.82, 10.26, 10.63, 12.05, 12.75, 12.98, 13.63, 13.84, 14.29, 14.44, 15.08];
const REMOTE_2026_LARGE_PK = [10.08, 10.47, 10.95, 11.36, 12.82, 13.56, 13.83, 14.52, 14.79, 15.32, 15.57, 16.3];

const REMOTE_2026_ROWS: FbaFeeRow[] = [
  ...remoteBands("small standard", UNIT, zipBands(SMALL_STANDARD_BANDS, REMOTE_2026_SMALL_NP, REMOTE_2026_SMALL_PK)),
  ...remoteBands("large standard", GREATER, zipBands(LARGE_STANDARD_BANDS, REMOTE_2026_LARGE_NP, REMOTE_2026_LARGE_PK)),
  remoteFormula("large standard", "3+ to 20 lb", 15.61, 16.95, 0.11, 0.25, 3),
  remoteFormula("small bulky", "0+ lb", 20.08, 21.84, 0.8, 1, 1),
  remoteFormula("large bulky", "0+ lb", 20.08, 21.84, 0.8, 1, 1),
  remoteFormula("extra-large", "0 to 50 lb", 37.43, 39.64, 0.8, 1, 1),
  remoteFormula("extra-large", "50+ to 70 lb", 71.76, 75.32, 0.8, 1, 51),
  remoteFormula("extra-large", "70+ to 150 lb", 78.64, 83.89, 1.17, 1, 71),
];

// 2027: only non-peak published; peak = 2027 rate + the 2026 peak premium of
// the same band (bulky from the 2026 bulky row, oversize from extra-large).
const REMOTE_2027_SMALL_NP = [8.95, 9.13, 9.3, 9.44, 9.58, 9.72, 9.87, 10.05];
const REMOTE_2027_LARGE_NP = [10.22, 10.59, 11.03, 11.41, 12.85, 13.56, 13.79, 14.45, 14.67, 15.12, 15.28, 15.93];
const premium = (np: number[], pk: number[]) => np.map((n, i) => pk[i] - n);
const plus = (base: number[], add: number[]) => base.map((n, i) => r2(n + add[i]));
const BULKY_26_PREMIUM = 21.84 - 20.08;

const REMOTE_2027_ROWS: FbaFeeRow[] = [
  ...remoteBands(
    "small standard",
    UNIT,
    zipBands(SMALL_STANDARD_BANDS, REMOTE_2027_SMALL_NP, plus(REMOTE_2027_SMALL_NP, premium(REMOTE_2026_SMALL_NP, REMOTE_2026_SMALL_PK))),
  ),
  ...remoteBands(
    "large standard",
    GREATER,
    zipBands(LARGE_STANDARD_BANDS, REMOTE_2027_LARGE_NP, plus(REMOTE_2027_LARGE_NP, premium(REMOTE_2026_LARGE_NP, REMOTE_2026_LARGE_PK))),
  ),
  remoteFormula("large standard", "3+ to 20 lb", 16.46, r2(16.46 + 16.95 - 15.61), 0.11, 0.25, 3),
  ...["small bulky", "medium bulky", "large bulky", "extra-large bulky"].map((t) =>
    remoteFormula(t, "0+ lb", 21.0, r2(21.0 + BULKY_26_PREMIUM), 0.81, 1, 1),
  ),
  remoteFormula("small oversize", "0 to 50 lb", 38.61, r2(38.61 + 39.64 - 37.43), 0.81, 1, 1),
  remoteFormula("medium oversize", "0 to 70 lb", 73.46, r2(73.46 + 75.32 - 71.76), 0.81, 1, 51),
  ...["large oversize", "long oversize", "special oversize light"].map((t) =>
    remoteFormula(t, "0 to 150 lb", 80.44, r2(80.44 + 83.89 - 78.64), 1.19, 1, 71),
  ),
];

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

export interface CaFeeSchedule {
  /** Same ids as the US schedules: the "Amazon fees" picker sets both. */
  id: FeeSchedule["id"];
  label: string;
  effectiveFrom: string;
  fuelSurchargeRate: number;
  fbaTiers: ReadonlyArray<CaSizeTier>;
  remote: FeeTableOverride;
  /** Set when holiday peak rates are estimated rather than published. */
  peakEstimate: string | null;
  storage: CaStorageRates;
}

export interface CaStorageRates {
  /** CAD per cubic metre per month, inventory up to 180 days old. */
  baseOffPeak: { standard: number; oversize: number };
  basePeak: { standard: number; oversize: number };
  /**
   * Extra CAD per cubic metre per month by inventory age, from the 7th month
   * on ([first month it applies, standard, oversize]). 2026: the aged
   * inventory surcharge on top of the base fee; 2027: the unified monthly
   * storage fee's age tiers, written as the step above the base rate.
   */
  agedExtra: ReadonlyArray<readonly [number, number, number]>;
  source: string;
}

export const CA_2026: CaFeeSchedule = {
  id: "us-2026",
  label: "2026 rates",
  effectiveFrom: "2026-01-15",
  fuelSurchargeRate: 0.035,
  fbaTiers: CA_2026_TIERS,
  remote: {
    regular: REMOTE_2026_ROWS,
    hazmat: [],
    sizeTiers: US_2026.table?.sizeTiers,
    tierByShippingWeight: true,
  },
  peakEstimate: null,
  storage: {
    baseOffPeak: { standard: 40, oversize: 28 },
    basePeak: { standard: 77, oversize: 49 },
    // Aged inventory surcharge (May 15, 2025 and after), excluding the
    // apparel/shoes/jewellery exemptions. Month 7 = 181-210 days.
    agedExtra: [
      [7, 24, 24], [8, 48, 48], [9, 72, 72], [10, 156, 156], [11, 172, 172], [12, 189, 189], [13, 330, 330],
    ],
    source: "Seller Central Canada G200612770 (monthly storage) + aged inventory surcharge",
  },
};

export const CA_2027: CaFeeSchedule = {
  id: "us-2027",
  label: "2027 rates",
  effectiveFrom: "2027-01-15",
  fuelSurchargeRate: 0.035,
  fbaTiers: CA_2027_TIERS,
  remote: {
    regular: REMOTE_2027_ROWS,
    hazmat: [],
    sizeTiers: US_2027.table?.sizeTiers,
    tierByShippingWeight: true,
  },
  peakEstimate:
    "Amazon.ca has published 2027 non-holiday rates only. Holiday peak (Oct 15 - Jan 14) is estimated as the 2027 rate plus the 2026 peak premium for the same tier and weight.",
  storage: {
    baseOffPeak: { standard: 40, oversize: 28 },
    basePeak: { standard: 77, oversize: 49 },
    // Unified monthly storage fee from Feb 1, 2027: 181-270 days 147/135,
    // 271-365 days 355/343, 366-455 days 408/396, 456+ days 461/449.
    agedExtra: [
      [7, 107, 107], [10, 315, 315], [13, 368, 368], [16, 421, 421],
    ],
    source: "Seller Central Canada GVZX6EAEL2KZ3SGA (unified monthly storage fee, from Feb 1, 2027)",
  },
};

export const CA_FEE_SCHEDULES: ReadonlyArray<CaFeeSchedule> = [CA_2026, CA_2027];

/** The Amazon.ca schedule for the year the US picker is on. */
export function caScheduleFor(schedule: Pick<FeeSchedule, "id">): CaFeeSchedule {
  return CA_FEE_SCHEDULES.find((s) => s.id === schedule.id) ?? CA_2026;
}

// ---------------------------------------------------------------------------
// Referral fees (Amazon.ca)
// ---------------------------------------------------------------------------

type CaReferralRule =
  | { kind: "flat"; rate: number }
  /** Whole price at `low` up to the limit, `high` above it. */
  | { kind: "threshold"; low: number; high: number; limit: number; lowIncludesLimit: boolean }
  /** `rate` on the part of the price up to the limit, `above` on the rest. */
  | { kind: "portion"; rate: number; limit: number; above: number };

interface CaReferral {
  rule: CaReferralRule;
  minFee: number;
  /** Amazon.ca's category name, for the breakdown. */
  caCategory: string;
  closingFee?: number;
}

const flat = (rate: number, caCategory: string, minFee = 0.4): CaReferral => ({ rule: { kind: "flat", rate }, minFee, caCategory });

/** Keyed by the calculator's (US) category names. */
export const CA_REFERRAL_FEES: Readonly<Record<string, CaReferral>> = {
  "amazon device accessories": flat(45, "Amazon Device Accessories"),
  "automotive and powersports": flat(12, "Automotive and Powersports"),
  "baby products": { rule: { kind: "threshold", low: 8, high: 15, limit: 15, lowIncludesLimit: true }, minFee: 0.4, caCategory: "Baby Products" },
  "backpacks, handbags, and luggage": flat(15, "Backpacks, Handbags and Luggage"),
  beauty: { rule: { kind: "threshold", low: 8, high: 15, limit: 15, lowIncludesLimit: true }, minFee: 0.4, caCategory: "Beauty, Health and Personal Care" },
  books: { ...flat(15, "Media", 0), closingFee: 1 },
  "cell phone devices": flat(8, "Consumer Electronics"),
  "cell phone accessories": { rule: { kind: "portion", rate: 15, limit: 100, above: 8 }, minFee: 0.4, caCategory: "Electronic Accessories" },
  "clothing and accessories": { rule: { kind: "threshold", low: 10, high: 17, limit: 20, lowIncludesLimit: false }, minFee: 0.4, caCategory: "Clothing and Accessories" },
  computers: flat(8, "Computers"),
  "consumer electronics": flat(8, "Consumer Electronics"),
  "electronics accessories": { rule: { kind: "portion", rate: 15, limit: 100, above: 8 }, minFee: 0.4, caCategory: "Electronic Accessories" },
  "furniture and decor": { rule: { kind: "portion", rate: 15, limit: 250, above: 10 }, minFee: 0.4, caCategory: "Furniture" },
  "grocery and gourmet food": { rule: { kind: "threshold", low: 8, high: 15, limit: 20, lowIncludesLimit: true }, minFee: 0, caCategory: "Grocery and Gourmet" },
  "health and personal care": { rule: { kind: "threshold", low: 8, high: 15, limit: 15, lowIncludesLimit: true }, minFee: 0.4, caCategory: "Beauty, Health and Personal Care" },
  "home and garden": flat(15, "Home and Kitchen / Lawn and Garden"),
  "industrial and scientific": flat(12, "Business, Industrial and Scientific Supplies"),
  jewelry: { rule: { kind: "portion", rate: 20, limit: 325, above: 5 }, minFee: 0.4, caCategory: "Jewellery" },
  "musical instruments": flat(15, "Musical Instruments and AV Production"),
  "office products": flat(15, "Office Products"),
  "personal computers": flat(8, "Computers"),
  "pet supplies": flat(15, "Pet Supplies"),
  "shoes, handbags, and sunglasses": flat(15, "Footwear"),
  "sports and outdoors": flat(15, "Sports and Outdoors"),
  "toys and games": flat(15, "Toys and Games"),
  watches: { rule: { kind: "portion", rate: 16, limit: 1500, above: 3 }, minFee: 0.4, caCategory: "Watches" },
  other: flat(15, "Everything Else"),
};

export interface CaReferralResult {
  fee: number;
  /** Effective rate, % of the price. */
  rate: number;
  caCategory: string | null;
  closingFee: number;
  error?: string;
}

export function calculateCaReferralFee(category: string, priceCad: number): CaReferralResult {
  const entry = CA_REFERRAL_FEES[(category ?? "").toLowerCase().trim()];
  if (!entry) return { fee: 0, rate: 0, caCategory: null, closingFee: 0, error: "Category not found" };
  const price = Number.isFinite(priceCad) && priceCad > 0 ? priceCad : 0;
  if (price === 0) return { fee: 0, rate: 0, caCategory: entry.caCategory, closingFee: 0 };
  const { rule } = entry;
  let fee: number;
  if (rule.kind === "flat") fee = (price * rule.rate) / 100;
  else if (rule.kind === "threshold") {
    const low = rule.lowIncludesLimit ? price <= rule.limit : price < rule.limit;
    fee = (price * (low ? rule.low : rule.high)) / 100;
  } else {
    fee = (Math.min(price, rule.limit) * rule.rate + Math.max(0, price - rule.limit) * rule.above) / 100;
  }
  fee = Math.max(fee, entry.minFee);
  return { fee, rate: (fee / price) * 100, caCategory: entry.caCategory, closingFee: entry.closingFee ?? 0 };
}

// ---------------------------------------------------------------------------
// Fee breakdown
// ---------------------------------------------------------------------------

export interface CaFeeInput {
  /** cm */
  length: number;
  width: number;
  height: number;
  /** kg */
  weight: number;
  /** Amazon.ca selling price, CAD. */
  sellingPriceCad: number;
  category: string;
  hazmat?: boolean;
  /** The product's SIPP switch, as for the US. */
  sippEligibleOverride?: boolean;
}

export interface CaFeeBreakdown {
  fulfillment: CaFulfillment;
  scheduleLabel: string;
  tier: string;
  /** "Standard" or "Oversize" for Amazon.ca storage (stock in Canada only). */
  storageClass: "standard" | "oversize" | null;
  /** The weight Amazon prices on, as shown on its card ("1,100 g", "2.5 lb"). */
  shippingWeightLabel: string;
  /** Unit weight vs dimensional weight, kg. */
  unitWeightKg: number;
  dimWeightKg: number;

  fulfillmentNonPeak: number;
  fulfillmentPeak: number;
  lowPrice: boolean;
  fuelSurchargeRate: number;
  surchargeNonPeak: number;
  surchargePeak: number;
  sippCertified: boolean;
  sippDiscount: number;

  fbaNonPeak: number;
  fbaPeak: number;
  fbaWeighted: number;

  referralFee: number;
  referralRate: number;
  referralCategory: string | null;
  closingFee: number;
  referralError?: string;

  totalWeighted: number;
  /** Fulfilment + surcharge, peak-weighted, before SIPP: lost on a return. */
  fulfillmentWeightedWithSurcharge: number;
  /** Peak rates are estimated (2027): the explanation, else null. */
  peakEstimate: string | null;
  /** Set when Amazon has no rate for this unit by this route. */
  unavailable: string | null;
  /** Things the figure leaves out, for the card. */
  notes: string[];
}

function sortedDims(l: number, w: number, h: number): [number, number, number] {
  const d = [l, w, h].sort((a, b) => b - a);
  return [d[0], d[1], d[2]];
}

function caTierOf(tiers: ReadonlyArray<CaSizeTier>, l: number, w: number, h: number, kg: number): CaTierRates {
  const [longest, median, shortest] = sortedDims(l, w, h);
  const lengthGirth = longest + 2 * (median + shortest);
  for (const t of tiers) {
    const ok =
      (t.maxUnitKg === null || kg <= t.maxUnitKg) &&
      (t.minUnitKgExclusive === undefined || kg > t.minUnitKgExclusive) &&
      (t.maxLongestCm === null || longest <= t.maxLongestCm) &&
      (t.maxMedianCm === null || median <= t.maxMedianCm) &&
      (t.maxShortestCm === null || shortest <= t.maxShortestCm) &&
      (t.maxLengthGirthCm === null || lengthGirth <= t.maxLengthGirthCm);
    if (ok) return t.rates;
  }
  return tiers[tiers.length - 1].rates;
}

function caTierFee(t: CaTierRates, grams: number, peak: boolean): number {
  for (const [max, np, pk] of t.bands) if (grams <= max) return peak ? pk : np;
  if (!t.over) return 0;
  const steps = Math.max(0, Math.ceil((grams - t.over.aboveGrams) / t.over.stepGrams - 1e-9));
  return r2((peak ? t.over.basePeak : t.over.base) + steps * t.over.perStep);
}

function caSippDiscount(t: CaTierRates, grams: number): number {
  if (t.sipp === undefined) return 0;
  if (typeof t.sipp === "number") return t.sipp;
  for (const [max, d] of t.sipp) if (grams <= max) return d;
  return 0;
}

const fmtGrams = (g: number) => (g >= 1000 ? `${(g / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })} kg` : `${g} g`);

/**
 * Amazon.ca fees for one unit, CAD: fulfilment (by route), fuel surcharge,
 * SIPP, referral, weighted (non-peak x 9 + peak x 3) / 12 as for the US.
 */
export function computeAmazonCaFees(
  input: CaFeeInput,
  schedule: CaFeeSchedule,
  fulfillment: CaFulfillment,
): CaFeeBreakdown {
  const length = input.length || 0;
  const width = input.width || 0;
  const height = input.height || 0;
  const kg = input.weight || 0;
  const price = Number.isFinite(input.sellingPriceCad) && input.sellingPriceCad > 0 ? input.sellingPriceCad : 0;
  const notes: string[] = [];
  if (input.hazmat) {
    notes.push("Dangerous goods: Amazon.ca's hazmat rules and Remote Fulfillment eligibility aren't modelled; regular rates shown.");
  }
  const referral = calculateCaReferralFee(input.category, price);
  const rate = schedule.fuelSurchargeRate;
  const dimKg = (length * width * height) / 5000;

  const empty = (unavailable: string | null): CaFeeBreakdown => ({
    fulfillment,
    scheduleLabel: schedule.label,
    tier: "Unknown",
    storageClass: null,
    shippingWeightLabel: "",
    unitWeightKg: kg,
    dimWeightKg: dimKg,
    fulfillmentNonPeak: 0,
    fulfillmentPeak: 0,
    lowPrice: false,
    fuelSurchargeRate: rate,
    surchargeNonPeak: 0,
    surchargePeak: 0,
    sippCertified: false,
    sippDiscount: 0,
    fbaNonPeak: 0,
    fbaPeak: 0,
    fbaWeighted: 0,
    referralFee: referral.fee,
    referralRate: referral.rate,
    referralCategory: referral.caCategory,
    closingFee: referral.closingFee,
    referralError: referral.error,
    totalWeighted: referral.fee + referral.closingFee,
    fulfillmentWeightedWithSurcharge: 0,
    peakEstimate: null,
    unavailable,
    notes,
  });

  if (!length || !width || !height || !kg) return empty(null);

  let tierName: string;
  let storageClass: CaFeeBreakdown["storageClass"] = null;
  let weightLabel: string;
  let feeNonPeak: number;
  let feePeak: number;
  let lowPrice = false;
  let sippCertified = false;
  let sippDiscount = 0;

  if (fulfillment === "ca-fba") {
    const tier = caTierOf(schedule.fbaTiers, length, width, height, kg);
    // Shipping weight: greater of unit and dimensional weight, rounded up to
    // the tier's step (100 g standard, 500 g oversize/bulky).
    const rawGrams = Math.max(kg, dimKg) * 1000;
    const grams = Math.ceil(rawGrams / tier.roundGrams - 1e-9) * tier.roundGrams;
    tierName = tier.tier;
    storageClass = tier.storage;
    weightLabel = fmtGrams(grams);
    feeNonPeak = caTierFee(tier, grams, false);
    feePeak = caTierFee(tier, grams, true);
    lowPrice = price > 0 && price < CA_LOW_PRICE_LIMIT;
    if (lowPrice) {
      feeNonPeak = r2(feeNonPeak - CA_LOW_PRICE_DISCOUNT);
      feePeak = r2(feePeak - CA_LOW_PRICE_DISCOUNT);
    }
    sippCertified =
      input.sippEligibleOverride !== false && checkSippEligibility(length, width, height) === "YES";
    sippDiscount = sippCertified ? caSippDiscount(tier, grams) : 0;
  } else {
    // US size tiers and weight bands, CAD rates. No SIPP or low-price rate
    // on the Remote Fulfillment card.
    const fba = calculateFBATierAndFee(length, width, height, kg, price, false, schedule.remote);
    if (!fba.weightBand || fba.feeNonPeak <= 0) {
      return empty(`Remote Fulfillment has no rate for a ${fba.tier.toLowerCase()} unit at this weight.`);
    }
    tierName = fba.tier;
    weightLabel = fba.weightBand;
    feeNonPeak = r2(fba.feeNonPeak);
    feePeak = r2(fba.feePeak);
  }

  const surchargeNonPeak = r2(feeNonPeak * rate);
  const surchargePeak = r2(feePeak * rate);
  const fbaNonPeak = feeNonPeak + surchargeNonPeak - sippDiscount;
  const fbaPeak = feePeak + surchargePeak - sippDiscount;
  const fbaWeighted = weighted(fbaNonPeak, fbaPeak);

  return {
    fulfillment,
    scheduleLabel: schedule.label,
    tier: tierName,
    storageClass,
    shippingWeightLabel: weightLabel,
    unitWeightKg: kg,
    dimWeightKg: fulfillment === "ca-fba" ? dimKg : (length * width * height) / 2.54 ** 3 / 139 / 2.20462,
    fulfillmentNonPeak: feeNonPeak,
    fulfillmentPeak: feePeak,
    lowPrice,
    fuelSurchargeRate: rate,
    surchargeNonPeak,
    surchargePeak,
    sippCertified,
    sippDiscount,
    fbaNonPeak,
    fbaPeak,
    fbaWeighted,
    referralFee: referral.fee,
    referralRate: referral.rate,
    referralCategory: referral.caCategory,
    closingFee: referral.closingFee,
    referralError: referral.error,
    totalWeighted: fbaWeighted + referral.fee + referral.closingFee,
    fulfillmentWeightedWithSurcharge: weighted(feeNonPeak + surchargeNonPeak, feePeak + surchargePeak),
    peakEstimate: schedule.peakEstimate,
    unavailable: null,
    notes,
  };
}

// ---------------------------------------------------------------------------
// Storage (stock in Canada)
// ---------------------------------------------------------------------------

/**
 * Amazon.ca storage for one unit over `months` months in stock, CAD.
 * Each month at the peak-weighted base rate ((off-peak x 9 + peak x 3) / 12),
 * plus the aged-inventory step for that month of age (7th month on).
 */
export function caStorageCost(
  cbmPerUnit: number,
  months: number,
  schedule: CaFeeSchedule,
  storageClass: "standard" | "oversize",
): number {
  if (!(cbmPerUnit > 0) || !(months > 0)) return 0;
  const s = schedule.storage;
  const base = weighted(s.baseOffPeak[storageClass], s.basePeak[storageClass]);
  let total = 0;
  const whole = Math.floor(months);
  const part = months - whole;
  const rateFor = (month: number) => {
    let extra = 0;
    for (const [from, std, over] of s.agedExtra) if (month >= from) extra = storageClass === "standard" ? std : over;
    return base + extra;
  };
  for (let m = 1; m <= whole; m++) total += rateFor(m);
  if (part > 0) total += rateFor(whole + 1) * part;
  return cbmPerUnit * total;
}

/** Amazon.ca storage rate per cubic metre per month at the peak-weighted base. */
export function caStorageRatePerCbm(schedule: CaFeeSchedule, storageClass: "standard" | "oversize"): number {
  return weighted(schedule.storage.baseOffPeak[storageClass], schedule.storage.basePeak[storageClass]);
}
