// Amazon.ca P&L for one unit, shared by the product page and the dashboard.
//
// The Amazon.ca price, Amazon's fees and Canadian storage are in CAD. Factory
// cost and freight are paid in US dollars and converted at the one exchange
// rate set in Fees Configuration. Profit is shown in both.

import {
  caScheduleFor,
  caStorageCost,
  computeAmazonCaFees,
  type CaFeeBreakdown,
  type CaFulfillment,
  type FeeSchedule,
} from "@platform/calc";
import type { Product } from "@/types/product";

/** Starting rate: about CA$1.42 per US$1 in early December 2026. Editable in Fees Configuration. */
export const DEFAULT_CAD_PER_USD = 1.42;
/** US$ per CBM to Amazon.ca, the inbound planner's flat China -> Canada rate. */
export const DEFAULT_CA_FREIGHT_PER_CBM = 220;

export const cadPerUsdOf = (p: Pick<Product, "cadPerUsd"> | undefined): number =>
  p?.cadPerUsd && p.cadPerUsd > 0 ? p.cadPerUsd : DEFAULT_CAD_PER_USD;

export const caFreightPerCbmOf = (p: Pick<Product, "caFreightPerCbm"> | undefined): number =>
  typeof p?.caFreightPerCbm === "number" && p.caFreightPerCbm >= 0 ? p.caFreightPerCbm : DEFAULT_CA_FREIGHT_PER_CBM;

export const caFulfillmentOf = (p: Pick<Product, "caFulfillment"> | undefined): CaFulfillment =>
  p?.caFulfillment === "remote" ? "remote" : "ca-fba";

export interface CanadaPnlInput {
  product: Product;
  /** The US schedule from the "Amazon fees" picker; Canada follows the same year. */
  schedule: FeeSchedule;
  priceCad: number;
  tacosPercent: number;
  /** Factory price inputs, US$. */
  factoryUsd: number;
  /** Volume per unit, cubic metres (as the US P&L computes it). */
  cbmPerUnit: number;
  /**
   * Remote Fulfillment only: the stock lives in the US, so freight and storage
   * are the US P&L's shipping & storage per unit, US$.
   */
  usShippingStorageUsd: number;
  /** Estimated returns, %. 0 leaves returns out (the dashboard does). */
  returnsPercent: number;
}

export interface CanadaPnl {
  cadPerUsd: number;
  fulfillment: CaFulfillment;
  fees: CaFeeBreakdown;
  priceCad: number;
  factoryCad: number;
  /** Stock in Canada: freight to Amazon.ca, CAD. Remote: US freight + storage, CAD. */
  freightCad: number;
  /** Stock in Canada: Amazon.ca storage, CAD. Remote: 0 (in freightCad). */
  storageCad: number;
  shippingStorageCad: number;
  amazonFeesCad: number;
  marketingCad: number;
  refundAdminCad: number;
  returnsCad: number;
  totalCostCad: number;
  profitCad: number;
  profitUsd: number;
  marginPercent: number;
}

export function computeCanadaPnl(input: CanadaPnlInput): CanadaPnl {
  const { product } = input;
  const fx = cadPerUsdOf(product);
  const fulfillment = caFulfillmentOf(product);
  const caSchedule = caScheduleFor(input.schedule);
  const priceCad = Number.isFinite(input.priceCad) && input.priceCad > 0 ? input.priceCad : 0;

  const fees = computeAmazonCaFees(
    {
      length: product.length ?? 0,
      width: product.width ?? 0,
      height: product.height ?? 0,
      weight: product.weight ?? 0,
      sellingPriceCad: priceCad,
      category: product.category ?? "",
      hazmat: !!product.hazmat,
      sippEligibleOverride: product.sippEligibleOverride ?? true,
    },
    caSchedule,
    fulfillment,
  );

  const factoryCad = input.factoryUsd * fx;
  let freightCad: number;
  let storageCad: number;
  if (fulfillment === "ca-fba") {
    freightCad = input.cbmPerUnit * caFreightPerCbmOf(product) * fx;
    storageCad = caStorageCost(input.cbmPerUnit, product.storageMonths ?? 1, caSchedule, fees.storageClass ?? "standard");
  } else {
    freightCad = input.usShippingStorageUsd * fx;
    storageCad = 0;
  }
  const shippingStorageCad = freightCad + storageCad;
  const amazonFeesCad = fees.totalWeighted;
  const marketingCad = (priceCad * (input.tacosPercent || 0)) / 100;

  // Same returns formula as the US P&L. Amazon.ca charges a returns
  // processing fee only on apparel and shoes, so none is added here.
  const refundAdminCad = Math.min(5, 0.2 * fees.referralFee);
  const returnsCad =
    ((input.returnsPercent || 0) / 100) *
    (factoryCad + shippingStorageCad + refundAdminCad + fees.fulfillmentWeightedWithSurcharge - fees.sippDiscount);

  const totalCostCad = factoryCad + amazonFeesCad + shippingStorageCad + marketingCad + returnsCad;
  const profitCad = priceCad - totalCostCad;

  return {
    cadPerUsd: fx,
    fulfillment,
    fees,
    priceCad,
    factoryCad,
    freightCad,
    storageCad,
    shippingStorageCad,
    amazonFeesCad,
    marketingCad,
    refundAdminCad,
    returnsCad,
    totalCostCad,
    profitCad,
    profitUsd: profitCad / fx,
    marginPercent: priceCad > 0 ? (profitCad / priceCad) * 100 : 0,
  };
}

export function fmtCad(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  return `${sign}CA$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtUsd(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  return `${sign}US$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
