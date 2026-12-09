// Monthly FBA aged-inventory report, emailed on the 1st (to the Slack
// channel's email address). Pure: built from the same rows the Aged Inventory
// page shows, so the email and the page always agree.

import type { AgedSku, AgedTotals } from "./agedInventory";

export interface AgedReportInput {
  reportId: string | null;
  /** When Amazon produced the report. */
  dataAsOf: string | null;
  rows: AgedSku[];
  totals: AgedTotals;
  /** Base URL of the fee auditor, for the link. */
  origin: string;
  /** Today, injectable for tests. */
  now?: Date;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Amazon charges the surcharge on the 15th; the next one from `now`. */
export function nextChargeDate(now: Date): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  return now.getUTCDate() <= 15 ? new Date(Date.UTC(y, m, 15)) : new Date(Date.UTC(y, m + 1, 15));
}
const day = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;

/** Amazon's widget buckets: 0-180, 181-270, 271-365, 365+. */
export function widgetBuckets(t: AgedTotals) {
  return [
    { label: "0–180 days", units: t.age0_90 + t.age91_180 },
    { label: "181–270 days", units: t.age181_270 },
    { label: "271–365 days", units: t.age271_330 + t.age331_365 },
    { label: "365+ days", units: t.age365Plus },
  ];
}

/** What is going on with a SKU, as facts - no advice. */
export function agedReason(r: AgedSku): string {
  const a = r.action;
  if (!a) return "";
  switch (a.kind) {
    case "no_sales":
      return `No sales in 90 days · ${num(r.totalUnits)} in stock`;
    case "sales_dropped":
      return `Sales fell: ${num(r.unitsShippedT30)} in 30 days vs ${num(r.unitsShippedT90)} in 90`;
    case "cliff":
      return `${num(r.cliffUnits)} units pass 270 days next month (~3.6x rate)`;
    case "slow_aged": {
      const next = r.monthlyLtsf + (r.stepUpNextMonth ?? 0);
      const pace = r.daysToSellAged == null ? "not selling" : `~${Math.ceil(r.daysToSellAged)} days to sell the aged units`;
      return `${r.stepUpNextMonth && r.stepUpNextMonth >= 0.5 ? `~${usd(next)}/mo next month · ` : ""}${pace}`;
    }
    case "aging_soon":
      return `${num(r.agingUnits)} units reach 181 days before they sell${
        r.projectedMonthlyLtsf ? ` (~${usd(r.projectedMonthlyLtsf)}/mo)` : ""
      }`;
    case "clears":
      return "Sells out of it within a month";
  }
}

export function agedReportSubject(i: AgedReportInput): string {
  const now = i.now ?? new Date();
  const need = i.rows.filter((r) => r.action?.urgent).length;
  return `FBA aged inventory, ${MONTHS[now.getUTCMonth()]} ${now.getUTCFullYear()}: ${usd(i.totals.monthlyLtsf)} surcharge on ${day(
    nextChargeDate(now),
  )}${need ? ` · ${need} SKUs need attention` : ""}`;
}

const TD = "padding:7px 8px;border-bottom:1px solid #eee;vertical-align:top";
const TH = "padding:6px 8px;text-align:left;font-size:11px;color:#71717a;text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid #e4e4e7";

export function agedReportHtml(i: AgedReportInput): string {
  const now = i.now ?? new Date();
  const t = i.totals;
  const charge = nextChargeDate(now);
  const need = i.rows.filter((r) => r.action?.urgent);
  const asOf = i.dataAsOf ? `${i.dataAsOf.slice(0, 10)} ${i.dataAsOf.slice(11, 16)} UTC` : "unknown";
  const link = `${i.origin}/?view=aged`;

  const buckets = widgetBuckets(t)
    .map(
      (b) =>
        `<td style="padding:8px 10px;text-align:center;border:1px solid #e4e4e7"><div style="font-size:11px;color:#71717a">${b.label}</div><div style="font-size:18px;font-weight:700;${
          b.label !== "0–180 days" && b.units > 0 ? "color:#b91c1c" : ""
        }">${num(b.units)}</div></td>`,
    )
    .join("");

  const needRows = need
    .map(
      (r) => `<tr>
<td style="${TD}"><div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;font-size:14px">${esc(r.sku)}</div><div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:#52525b">${esc(r.asin ?? "")}</div></td>
<td style="${TD};text-align:right">${r.activeUnits ? `<b style="color:#b91c1c">${num(r.activeUnits)}</b>` : "—"}</td>
<td style="${TD};text-align:right">${r.age91_180 ? `<span style="color:#b45309">${num(r.age91_180)}</span>` : "—"}</td>
<td style="${TD};text-align:right;white-space:nowrap">${r.monthlyLtsf > 0 ? `<b style="color:#b91c1c">${usd(r.monthlyLtsf)}</b>` : "—"}</td>
<td style="${TD};font-size:13px">${esc(agedReason(r))}</td>
</tr>`,
    )
    .join("");

  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b;max-width:760px">
<div style="background:${t.monthlyLtsf > 0 ? "#fef3c7" : "#dcfce7"};border:1px solid ${t.monthlyLtsf > 0 ? "#fcd34d" : "#86efac"};border-radius:8px;padding:14px 16px;margin-bottom:14px">
<div style="font-size:18px;font-weight:700">${usd(t.monthlyLtsf)} aged inventory surcharge on ${day(charge)}</div>
<div style="font-size:13px;color:#52525b;margin-top:4px">Amazon's estimate on ${num(t.chargedUnits)} units.${
    t.stepUpNextMonth > 0 ? ` About <b>+${usd(t.stepUpNextMonth)}</b> more the month after, if those units don't sell.` : ""
  }</div>
</div>
<table style="border-collapse:collapse;width:100%;margin-bottom:6px"><tr>${buckets}</tr></table>
<p style="font-size:12px;color:#71717a;margin:0 0 18px">US units on hand by age, ${num(t.totalUnits)} in all. Same buckets as Amazon's Aged Inventory widget.</p>
${
  need.length
    ? `<h3 style="font-size:15px;margin:0 0 6px">${need.length} SKUs need attention</h3>
<table style="border-collapse:collapse;width:100%;font-size:13px">
<tr><th style="${TH}">SKU / ASIN</th><th style="${TH};text-align:right">181+ days</th><th style="${TH};text-align:right">91–180</th><th style="${TH};text-align:right">Surcharge</th><th style="${TH}">Why</th></tr>
${needRows}
</table>`
    : `<p style="font-size:14px;color:#15803d;font-weight:600">✓ Nothing needs attention this month.</p>`
}
<p style="margin:18px 0 0"><a href="${link}" style="display:inline-block;background:#2f6fd6;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-weight:600">Open Aged Inventory in the fee auditor</a></p>
<p style="font-size:11px;color:#a1a1aa;margin:6px 0 0">Amazon's FBA Inventory Planning report ${esc(i.reportId ?? "")}, ${asOf}. Every SKU is in the attached CSV. The link opens on the PC running the fee auditor.</p>
</div>`;
}

export function agedReportCsv(i: AgedReportInput): string {
  const head = [
    "sku", "asin", "total_units", "age_0_90", "age_91_180", "age_181_270", "age_271_330", "age_331_365", "age_365_plus",
    "surcharge_next_charge_usd", "units_charged_next", "step_up_next_month_usd", "units_aging_before_sold",
    "sold_last_30d", "sold_last_90d", "needs_attention", "why",
  ];
  const cell = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = i.rows.map((r) =>
    [
      r.sku, r.asin, r.totalUnits, r.age0_90, r.age91_180, r.age181_270, r.age271_330, r.age331_365, r.age365Plus,
      r.monthlyLtsf, r.chargedUnits, r.stepUpNextMonth ?? "", r.agingUnits, r.unitsShippedT30, r.unitsShippedT90,
      r.action?.urgent ? "yes" : "", agedReason(r),
    ].map(cell).join(","),
  );
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}
