"use client";

// The Amazon.ca part of a product card, shown when the page is switched to
// Amazon.ca: Amazon's fees for the product's route into Canada, shipping and
// storage, marketing, returns and the P&L, in CAD with US$ alongside.

import React from "react";
import { Card, CardContent, CardHeader, CardTitle, Input, Label } from "@platform/ui";
import { CA_FULFILLMENT_LABEL, CA_LOW_PRICE_LIMIT, caScheduleFor, caStorageRatePerCbm, type FeeSchedule } from "@platform/calc";
import { caFreightPerCbmOf, fmtCad, fmtUsd, type CanadaPnl } from "@/lib/canada-pnl";
import type { Product } from "@/types/product";

interface Props {
  product: Product;
  updateProduct: (id: number, field: keyof Product, value: string | number | boolean | undefined) => void;
  pnl: CanadaPnl;
  schedule: FeeSchedule;
  cbmPerUnit: number;
  /** US shipping & storage per unit (US$), for the Remote Fulfillment route. */
  usShippingStorageUsd: number;
  marketingPercent: number;
  onMarketingPercentChange: (value: number) => void;
}

function Row({ label, value, sub, strong, title }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; strong?: boolean; title?: string }) {
  return (
    <div className={`flex justify-between gap-4 text-sm ${strong ? "font-semibold border-t pt-2 mt-2" : ""}`} title={title}>
      <span className={strong ? "text-card-foreground" : "text-muted-foreground"}>{label}</span>
      <span className="text-right">
        <span className={strong ? "" : "font-medium"}>{value}</span>
        {sub && <span className="block text-xs font-normal text-muted-foreground">{sub}</span>}
      </span>
    </div>
  );
}

export default function AmazonCanadaSection({
  product,
  updateProduct,
  pnl,
  schedule,
  cbmPerUnit,
  usShippingStorageUsd,
  marketingPercent,
  onMarketingPercentChange,
}: Props) {
  const { fees, cadPerUsd: fx } = pnl;
  const caSchedule = caScheduleFor(schedule);
  const usd = (cad: number) => fmtUsd(cad / fx);
  const months = product.storageMonths ?? 1;
  const freightPerCbm = caFreightPerCbmOf(product);
  const hasDims = (product.length ?? 0) > 0 && (product.width ?? 0) > 0 && (product.height ?? 0) > 0 && (product.weight ?? 0) > 0;

  return (
    <div className="space-y-6 mb-8">
      {/* Amazon.ca fees */}
      <Card className="bg-red-50/60 border-red-300">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg text-red-900">Amazon.ca fees</CardTitle>
          <p className="text-sm text-muted-foreground">
            {CA_FULFILLMENT_LABEL[pnl.fulfillment]} · {caSchedule.label} · CAD
          </p>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {!hasDims ? (
            <p className="text-sm text-muted-foreground">Enter the box size and weight to price Amazon.ca&apos;s fees.</p>
          ) : fees.unavailable ? (
            <p className="text-sm font-medium text-destructive">{fees.unavailable}</p>
          ) : (
            <>
              <Row
                label={pnl.fulfillment === "remote" ? "Size tier (US tiers)" : "Size tier"}
                value={fees.tier}
                sub={`Priced at ${fees.shippingWeightLabel}${
                  fees.dimWeightKg > fees.unitWeightKg ? " (dimensional weight)" : ""
                }`}
              />
              <Row
                label="Fulfilment fee, non-peak / peak"
                value={`${fmtCad(fees.fulfillmentNonPeak)} / ${fmtCad(fees.fulfillmentPeak)}`}
                sub={fees.lowPrice ? `Low-Price FBA rate: price under CA$${CA_LOW_PRICE_LIMIT}, CA$0.80 off` : undefined}
              />
              <Row
                label={`Fuel & logistics surcharge (${(fees.fuelSurchargeRate * 100).toFixed(1)}%)`}
                value={`${fmtCad(fees.surchargeNonPeak)} / ${fmtCad(fees.surchargePeak)}`}
              />
              {fees.sippDiscount > 0 && <Row label="SIPP discount" value={`−${fmtCad(fees.sippDiscount)}`} />}
              <Row
                label="FBA fee, weighted (9 months non-peak, 3 peak)"
                value={fmtCad(fees.fbaWeighted)}
                sub={usd(fees.fbaWeighted)}
              />
            </>
          )}
          <Row
            label={`Referral fee${
              fees.referralCategory
                ? ` (${fees.referralCategory}${fees.referralRate > 0 ? `, ${fees.referralRate.toFixed(1)}%` : ""})`
                : ""
            }`}
            value={fees.referralError ? "—" : fmtCad(fees.referralFee)}
            sub={fees.referralError ? "No Amazon.ca referral rate for this category" : usd(fees.referralFee)}
          />
          {fees.closingFee > 0 && <Row label="Closing fee (media)" value={fmtCad(fees.closingFee)} />}
          <Row label="Total Amazon.ca fees" value={fmtCad(pnl.amazonFeesCad)} sub={usd(pnl.amazonFeesCad)} strong />
          {fees.peakEstimate && hasDims && !fees.unavailable && (
            <p className="text-xs text-amber-700 pt-1">Peak fees estimated. {fees.peakEstimate}</p>
          )}
          {pnl.fulfillment === "remote" && hasDims && !fees.unavailable && (
            <p className="text-xs text-muted-foreground pt-1">
              Remote Fulfillment uses the US size tiers and has no SIPP discount or low-price rate.
            </p>
          )}
          {fees.notes.map((n) => (
            <p key={n} className="text-xs text-amber-700">{n}</p>
          ))}
        </CardContent>
      </Card>

      {/* Shipping & storage */}
      <Card className="bg-cyan-50 border-cyan-400">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg text-cyan-800">Shipping &amp; storage (Canada)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {pnl.fulfillment === "ca-fba" ? (
            <>
              <Row
                label="Freight to Amazon.ca"
                value={fmtCad(pnl.freightCad)}
                sub={`${cbmPerUnit.toFixed(4)} m³ × US$${freightPerCbm.toFixed(0)}/CBM = ${usd(pnl.freightCad)}`}
              />
              <Row
                label={`Amazon.ca storage (${fees.storageClass === "oversize" ? "oversize" : "standard"}), ${months} month${months === 1 ? "" : "s"}`}
                value={fmtCad(pnl.storageCad)}
                sub={`CA$${caStorageRatePerCbm(caSchedule, fees.storageClass ?? "standard").toFixed(2)}/m³ a month (9 months off-peak, 3 peak)${months > 6 ? ", aged rates from the 7th month" : ""}`}
              />
            </>
          ) : (
            <Row
              label="Stock stays in the US: US freight + storage"
              value={fmtCad(pnl.freightCad)}
              sub={`${fmtUsd(usShippingStorageUsd)}, as in the US P&L (${product.fulfillmentMethod || "100% FBA"})`}
            />
          )}
          <div className="flex items-center justify-between gap-4 pt-2">
            <Label htmlFor={`ca-months-${product.id}`} className="text-sm text-muted-foreground">
              Storage months
            </Label>
            <Input
              id={`ca-months-${product.id}`}
              type="number"
              min="0"
              step="1"
              value={months}
              onChange={(e) => updateProduct(product.id, "storageMonths", e.target.value === "" ? undefined : parseFloat(e.target.value) || 0)}
              className="h-9 w-24 text-right"
            />
          </div>
          <Row label="Total shipping & storage" value={fmtCad(pnl.shippingStorageCad)} sub={usd(pnl.shippingStorageCad)} strong />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Marketing */}
        <Card className="bg-destructive/5 border-destructive">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg text-destructive">Marketing</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={`ca-tacos-${product.id}`} className="text-sm text-muted-foreground">
                TACOS (%)
              </Label>
              <Input
                id={`ca-tacos-${product.id}`}
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={Number.isFinite(marketingPercent) ? marketingPercent : 0}
                onChange={(e) => onMarketingPercentChange(e.target.value === "" ? 0 : parseFloat(e.target.value) || 0)}
                onBlur={(e) => updateProduct(product.id, "marketingTacosPercentage", parseFloat(e.target.value) || 0)}
                className="h-9 w-24 text-right"
              />
            </div>
            <Row label="Marketing per unit" value={fmtCad(pnl.marketingCad)} sub={usd(pnl.marketingCad)} strong />
          </CardContent>
        </Card>

        {/* Returns */}
        <Card className="bg-rose-50 border-rose-400">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg text-rose-800">Customer returns</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={`ca-returns-${product.id}`} className="text-sm text-muted-foreground">
                Estimated returns (%)
              </Label>
              <Input
                id={`ca-returns-${product.id}`}
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={product.estimatedReturnsPercentage ?? 0}
                onChange={(e) => updateProduct(product.id, "estimatedReturnsPercentage", e.target.value === "" ? undefined : parseFloat(e.target.value) || 0)}
                className="h-9 w-24 text-right"
              />
            </div>
            <Row label="Refund administration fee" value={fmtCad(pnl.refundAdminCad)} />
            <Row
              label="Total refund cost per unit"
              value={fmtCad(pnl.returnsCad)}
              sub="Returns % × (factory + shipping & storage + admin fee + FBA fee − SIPP)"
              strong
            />
          </CardContent>
        </Card>
      </div>

      {/* P&L */}
      <Card className="border-2 border-primary/40">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Amazon.ca P&amp;L per unit</CardTitle>
          <p className="text-sm text-muted-foreground">
            CA${fx.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")} per US$1 (Fees Configuration). Factory cost and freight are paid in US$.
          </p>
        </CardHeader>
        <CardContent className="space-y-1.5">
          <Row label="Amazon.ca price" value={fmtCad(pnl.priceCad)} sub={usd(pnl.priceCad)} />
          <Row label="Factory price inputs" value={fmtCad(pnl.factoryCad)} sub={usd(pnl.factoryCad)} />
          <Row label="Amazon.ca fees" value={fmtCad(pnl.amazonFeesCad)} sub={usd(pnl.amazonFeesCad)} />
          <Row label="Shipping & storage" value={fmtCad(pnl.shippingStorageCad)} sub={usd(pnl.shippingStorageCad)} />
          <Row label="Marketing" value={fmtCad(pnl.marketingCad)} sub={usd(pnl.marketingCad)} />
          <Row label="Returns" value={fmtCad(pnl.returnsCad)} sub={usd(pnl.returnsCad)} />
          <Row label="Total cost" value={fmtCad(pnl.totalCostCad)} sub={usd(pnl.totalCostCad)} strong />
          <div className={`flex justify-between gap-4 text-base font-bold pt-1 ${pnl.profitCad >= 0 ? "text-primary" : "text-destructive"}`}>
            <span>Profit</span>
            <span className="text-right">
              {fmtCad(pnl.profitCad)}
              <span className="block text-sm font-semibold">{fmtUsd(pnl.profitUsd)}</span>
            </span>
          </div>
          <Row label="Margin" value={pnl.priceCad > 0 ? `${pnl.marginPercent.toFixed(1)}%` : "—"} />
          {pnl.priceCad === 0 && (
            <p className="text-sm text-amber-700 pt-1">Enter the Amazon.ca price (CA$) in Product Information.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
