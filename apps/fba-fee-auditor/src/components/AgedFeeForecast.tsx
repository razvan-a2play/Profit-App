"use client";

import { useMemo, useState } from "react";
import type { AgedSku } from "@/lib/agedInventory";
import { simulateAged } from "@/lib/agedSimulation";
import { nextChargeDate } from "@/lib/agedReport";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} 15, ${iso.slice(0, 4)}`;
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => Math.round(n).toLocaleString("en-US");

/**
 * Month-by-month forecast of one SKU's aged units and aged-inventory fee, at
 * today's sales pace or one typed in, with the pace that clears it sooner.
 */
export function AgedFeeForecast({ r }: { r: AgedSku }) {
  const first = useMemo(() => nextChargeDate(new Date()).toISOString().slice(0, 10), []);
  const [pace, setPace] = useState<string>(String(Math.round(r.salesPerDay * 10) / 10));
  const perDay = Math.max(0, Number(pace) || 0);
  const sim = useMemo(() => simulateAged(r, first, perDay), [r, first, perDay]);
  const charged = sim.months.filter((m) => m.agedUnits > 0);
  const today = Math.round(r.salesPerDay * 10) / 10;

  return (
    <div className="space-y-3 rounded-md border border-border bg-muted/30 p-4 text-sm">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <label className="space-y-1">
          <span className="block text-xs text-muted-foreground">Sales per day</span>
          <input
            type="number"
            min={0}
            step="0.1"
            value={pace}
            onChange={(e) => setPace(e.target.value)}
            className="h-8 w-24 rounded-md border border-border bg-background px-2 tabular-nums"
          />
        </label>
        <span className="pb-1.5 text-xs text-muted-foreground">
          Today: {today}/day ({num(r.unitsShippedT30)} in 30 days, {num(r.unitsShippedT90)} in 90).{" "}
          {perDay !== today && (
            <button className="text-primary hover:underline" onClick={() => setPace(String(today))}>
              Reset
            </button>
          )}
        </span>
        <div className="ml-auto pb-1 text-right">
          {sim.clearBy ? (
            <div className="font-semibold">
              Clear of aged stock by {dateLabel(sim.clearBy)}
              {sim.totalCharge != null && (
                <span className="text-destructive"> · {usd(sim.totalCharge)} in aged fees until then</span>
              )}
            </div>
          ) : (
            <div className="font-semibold text-destructive">
              Not clear within 12 months at this pace
              {sim.totalCharge != null && ` · ${usd(sim.totalCharge)} in aged fees over the year`}
            </div>
          )}
        </div>
      </div>

      <table className="w-full max-w-3xl text-xs">
        <thead className="text-muted-foreground">
          <tr className="border-b border-border">
            <th className="py-1.5 pr-3 text-left font-medium">Charge date</th>
            <th className="py-1.5 pr-3 text-right font-medium">Aged units (181+)</th>
            <th className="py-1.5 pr-3 text-right font-medium">Of which 271+</th>
            <th className="py-1.5 pr-3 text-right font-medium">Aged fee</th>
            <th className="py-1.5 text-right font-medium">Sold before next charge</th>
          </tr>
        </thead>
        <tbody>
          {sim.months.map((m, i) => (
            <tr key={m.date} className="border-b border-border/60">
              <td className="py-1.5 pr-3">
                {dateLabel(m.date)}
                {i === 0 && <span className="text-muted-foreground"> (Amazon&apos;s count)</span>}
              </td>
              <td className={`py-1.5 pr-3 text-right tabular-nums ${m.agedUnits > 0 ? "text-destructive" : "text-success"}`}>
                {m.agedUnits > 0 ? num(m.agedUnits) : "0 ✓"}
              </td>
              <td className={`py-1.5 pr-3 text-right tabular-nums ${m.over270 > 0 ? "font-semibold text-destructive" : "text-muted-foreground/50"}`}>
                {m.over270 > 0 ? num(m.over270) : "—"}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                {m.charge == null ? "?" : m.charge > 0 ? <span className="text-destructive">{usd(m.charge)}</span> : "—"}
              </td>
              <td className="py-1.5 text-right tabular-nums text-muted-foreground">
                {m.agedUnits > 0 || i === 0 ? num(m.soldAfter) : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {charged.length > 1 && (
        <p className="text-xs">
          <span className="text-muted-foreground">To be clear sooner, sell per day: </span>
          {sim.targets.map((t, i) => (
            <span key={t.date}>
              {i > 0 && " · "}
              by {dateLabel(t.date)} <b className="tabular-nums">{t.perDay}</b>
            </span>
          ))}
        </p>
      )}

      <p className="text-[11px] leading-snug text-muted-foreground">
        Starts from Amazon&apos;s own count of units by age at the next charge. Each month every unit ages 30
        days and a month of sales leaves, oldest first. Fee = units × {r.itemVolumeCuFt ?? "?"} cu ft × Amazon&apos;s
        published rate for that age ($0.50 at 181 days … $5.45 at 271 … $7.90 past 455). Assumes no new stock
        arrives and sales hold at the pace above.
      </p>
    </div>
  );
}
