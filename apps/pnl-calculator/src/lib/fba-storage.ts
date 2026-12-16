// Amazon FBA storage rate for a product, $ per cubic foot per month, averaged
// over the year (9 months January-September, 3 months October-December).
//
// Dangerous goods pay Amazon's hazmat storage rates. Every storage figure (the
// Shipping & Storage card, the P&L total, TikTok and the dashboard) reads the
// rate from here: the total and the dashboard used to charge hazmat products
// the regular rate.

import type { Product } from "@/types/product";

type StorageFields = Pick<
  Product,
  | "length"
  | "width"
  | "height"
  | "weight"
  | "hazmat"
  | "amazonFBAStorageFeeNonPeak"
  | "amazonFBAStorageFeePeak"
  | "hazmatStorageFeeNonPeak"
  | "hazmatStorageFeePeak"
  | "hazmatOversizeStorageFeeNonPeak"
  | "hazmatOversizeStorageFeePeak"
>;

const yearAverage = (nonPeak: number, peak: number) => (nonPeak * 9 + peak * 3) / 12;

/** Larger than Amazon's large standard size (18 x 14 x 8 in, 20 lb). */
function isOversize(p: Pick<Product, "length" | "width" | "height" | "weight">): boolean {
  const [longest, median, shortest] = [p.length, p.width, p.height]
    .map((cm) => (cm || 0) / 2.54)
    .sort((a, b) => b - a);
  const weightLb = (p.weight || 0) / 0.453592;
  return weightLb > 20 || longest > 18 || median > 14 || shortest > 8;
}

/** The regular rate, whatever the product's hazmat tick says. */
export function regularFbaStorageAvgFee(
  p: Pick<Product, "amazonFBAStorageFeeNonPeak" | "amazonFBAStorageFeePeak">,
): number {
  return yearAverage(p.amazonFBAStorageFeeNonPeak ?? 0, p.amazonFBAStorageFeePeak ?? 0);
}

/** The rate the product pays: hazmat rates when it's ticked as dangerous goods. */
export function fbaStorageAvgFee(p: StorageFields): number {
  if (!p.hazmat) return regularFbaStorageAvgFee(p);
  return isOversize(p)
    ? yearAverage(p.hazmatOversizeStorageFeeNonPeak || 0.78, p.hazmatOversizeStorageFeePeak || 2.43)
    : yearAverage(p.hazmatStorageFeeNonPeak || 0.99, p.hazmatStorageFeePeak || 3.63);
}
