// Monthly AWD ageing report, emailed on the 1st with the FBA one. Facts only:
// what is in AWD by age today, and what will be over 365 days at the next
// charge date if none of it leaves - no sales forecast.
//
// Amazon gives no AWD age in any API or report; ages are rebuilt from the
// receipt history (see awdAgeing.ts), so the email says so and points at
// Amazon's AWD dashboard as the check.

import { AGED_AFTER_DAYS, AGED_TIER_FROM, AWD_RATES, type AgeLayer, type SkuAgeing } from "./awdAgeing";

export interface AwdReportInput {
  asOf: string;
  skus: SkuAgeing[];
  historyFrom: string | null;
  receiptsComplete: boolean;
  origin: string;
  now?: Date;
}

const DAY = 86_400_000;
const days = (from: string, to: string) =>
  Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The date aged AWD stock is next measured: the tier start, else the 1st of a month. */
export function awdChargeDate(now: Date): string {
  const today = now.toISOString().slice(0, 10);
  const first =
    now.getUTCDate() === 1 ? today : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  return first < AGED_TIER_FROM ? AGED_TIER_FROM : first;
}

const isAgedOn = (l: AgeLayer, date: string) => l.receivedDate == null || days(l.receivedDate, date) > AGED_AFTER_DAYS;

export interface AwdSkuLine {
  sku: string;
  onHand: number;
  oldestDate: string | null;
  /** Units over 365 days on the charge date if none leave AWD. */
  agedOnDate: number;
  /** Extra a month over standard storage for those units. Null without carton size. */
  extraMonthly: number | null;
  /** Units over 365 days today. */
  agedToday: number;
}

export function awdSkuLine(s: SkuAgeing, date: string, today: string): AwdSkuLine {
  let agedOnDate = 0;
  let agedToday = 0;
  let extra = 0;
  for (const l of s.layers) {
    if (isAgedOn(l, today)) agedToday += l.units;
    if (!isAgedOn(l, date)) continue;
    agedOnDate += l.units;
    if (s.cuftPerUnit) extra += l.units * s.cuftPerUnit * (AWD_RATES[l.region].aged - AWD_RATES[l.region].standard);
  }
  return {
    sku: s.sku,
    onHand: s.onHand,
    oldestDate: s.oldestDate,
    agedOnDate,
    extraMonthly: s.cuftPerUnit ? Math.round(extra * 100) / 100 : null,
    agedToday,
  };
}

/** Units in AWD today by age, from the receipt-dated layers. */
export function awdBuckets(skus: SkuAgeing[], today: string) {
  const b = { upTo180: 0, d181to365: 0, over365: 0 };
  for (const s of skus)
    for (const l of s.layers) {
      const age = l.receivedDate == null ? Infinity : days(l.receivedDate, today);
      if (age <= 180) b.upTo180 += l.units;
      else if (age <= AGED_AFTER_DAYS) b.d181to365 += l.units;
      else b.over365 += l.units;
    }
  return b;
}

function summary(i: AwdReportInput) {
  const now = i.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const date = awdChargeDate(now);
  const lines = i.skus.map((s) => awdSkuLine(s, date, today)).sort((a, b) => (b.extraMonthly ?? 0) - (a.extraMonthly ?? 0) || b.agedOnDate - a.agedOnDate);
  const aged = lines.filter((l) => l.agedOnDate > 0);
  return {
    now,
    today,
    date,
    lines,
    aged,
    units: aged.reduce((t, l) => t + l.agedOnDate, 0),
    extra: Math.round(aged.reduce((t, l) => t + (l.extraMonthly ?? 0), 0) * 100) / 100,
    tierStarted: today >= AGED_TIER_FROM,
  };
}

export function awdReportSubject(i: AwdReportInput): string {
  const s = summary(i);
  const mon = `${MONTHS[s.now.getUTCMonth()]} ${s.now.getUTCFullYear()}`;
  return s.units > 0
    ? `AWD ageing, ${mon}: ${num(s.units)} units over 365 days on ${label(s.date)} · +${usd(s.extra)}/month`
    : `AWD ageing, ${mon}: nothing over 365 days on ${label(s.date)}`;
}

const TD = "padding:7px 8px;border-bottom:1px solid #eee;vertical-align:top";
const TH = "padding:6px 8px;text-align:left;font-size:11px;color:#71717a;text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid #e4e4e7";

export function awdReportHtml(i: AwdReportInput): string {
  const s = summary(i);
  const b = awdBuckets(i.skus, s.today);
  const cell = (lab: string, units: number, red: boolean) =>
    `<td style="padding:8px 10px;text-align:center;border:1px solid #e4e4e7"><div style="font-size:11px;color:#71717a">${lab}</div><div style="font-size:18px;font-weight:700;${
      red && units > 0 ? "color:#b91c1c" : ""
    }">${num(units)}</div></td>`;
  const rows = s.aged
    .map(
      (l) => `<tr>
<td style="${TD}"><div style="font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;font-size:14px">${esc(l.sku)}</div></td>
<td style="${TD};text-align:right">${num(l.onHand)}</td>
<td style="${TD};text-align:right"><b style="color:#b91c1c">${num(l.agedOnDate)}</b></td>
<td style="${TD};white-space:nowrap">${l.oldestDate ? label(l.oldestDate) : "before history"}</td>
<td style="${TD};text-align:right;white-space:nowrap">${l.extraMonthly == null ? "no carton size" : `+${usd(l.extraMonthly)}`}</td>
</tr>`,
    )
    .join("");

  const banner = s.units > 0
    ? `<div style="font-size:18px;font-weight:700">${num(s.units)} AWD units will be over 365 days old on ${label(s.date)}</div>
<div style="font-size:13px;color:#52525b;margin-top:4px">If none of them leave AWD before then: about <b>+${usd(s.extra)}/month</b> on top of normal AWD storage (2.5x the rate for those units).${
        s.tierStarted ? "" : ` Amazon starts this aged-inventory charge on ${label(AGED_TIER_FROM)}.`
      }</div>`
    : `<div style="font-size:18px;font-weight:700">Nothing in AWD will be over 365 days on ${label(s.date)}</div>`;

  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b;max-width:760px">
<div style="background:${s.units > 0 ? "#fef3c7" : "#dcfce7"};border:1px solid ${s.units > 0 ? "#fcd34d" : "#86efac"};border-radius:8px;padding:14px 16px;margin-bottom:14px">${banner}</div>
<table style="border-collapse:collapse;width:100%;margin-bottom:6px"><tr>${cell("0–180 days", b.upTo180, false)}${cell("181–365 days", b.d181to365, false)}${cell("Over 365 days", b.over365, true)}</tr></table>
<p style="font-size:12px;color:#71717a;margin:0 0 18px">Units in AWD today by age, ${num(b.upTo180 + b.d181to365 + b.over365)} in all.</p>
${
  s.aged.length
    ? `<h3 style="font-size:15px;margin:0 0 6px">${s.aged.length} SKUs with stock over 365 days on ${label(s.date)}</h3>
<table style="border-collapse:collapse;width:100%;font-size:13px">
<tr><th style="${TH}">SKU</th><th style="${TH};text-align:right">In AWD</th><th style="${TH};text-align:right">Over 365 days</th><th style="${TH}">Oldest received</th><th style="${TH};text-align:right">Extra a month</th></tr>
${rows}
</table>`
    : ""
}
<p style="margin:18px 0 0"><a href="${i.origin}/?view=awd-ageing" style="display:inline-block;background:#2f6fd6;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-weight:600">Open AWD Ageing in the fee auditor</a></p>
<p style="font-size:11px;color:#a1a1aa;margin:6px 0 0">Amazon gives no AWD age in its API or reports, so ages are rebuilt from AWD receipts since ${
    i.historyFrom ? label(i.historyFrom) : "the start of the history"
  }${i.receiptsComplete ? "" : " (some months missing)"}, oldest leaving first. Check against Seller Central's AWD inventory page. Every SKU is in the attached CSV. The link opens on the PC running the fee auditor.</p>
</div>`;
}

export function awdReportCsv(i: AwdReportInput): string {
  const s = summary(i);
  const head = ["sku", "units_in_awd", "units_over_365_today", `units_over_365_on_${s.date}`, "oldest_received", "extra_per_month_usd"];
  const lines = s.lines.map((l) => [l.sku, l.onHand, l.agedToday, l.agedOnDate, l.oldestDate ?? "before history", l.extraMonthly ?? ""].join(","));
  return [head.join(","), ...lines].join("\r\n") + "\r\n";
}
