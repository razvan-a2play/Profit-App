// Two Amazon fee reports side by side, per SKU, so the person reading an alert
// can check the comparison themselves: which reports, and every number.

import { auditPricingAt, type AmazonMeasuredRow } from "@platform/calc";
import { SIDE_TOLERANCE_IN, WEIGHT_TOLERANCE_LB } from "./measurementChanges";

export interface ReportRef {
  reportId: string;
  createdAt: string | null;
}

export interface Measured {
  longest: number | null;
  median: number | null;
  shortest: number | null;
  weightLb: number | null;
  tier: string | null;
  fee: number | null;
  /** The listing price the fee was worked out at (older saved checks have none). */
  price?: number | null;
}

export interface ComparisonRow {
  sku: string;
  asin: string | null;
  previous: Measured | null;
  current: Measured | null;
  /** Dimensions, weight or tier differ beyond Amazon's rounding. */
  changed: boolean;
  /** The fee differs (rates or a re-measure). */
  feeChanged: boolean;
  /** Why the fee changed with the same measurement, when we can tell. */
  feeReason?: FeeReason | null;
}

export interface FeeReason {
  /** False when nothing we know explains it: worth a look. */
  explained: boolean;
  text: string;
}

export interface ReportComparison {
  previous: ReportRef;
  current: ReportRef;
  rows: ComparisonRow[];
}

const measured = (r: AmazonMeasuredRow | undefined): Measured | null =>
  r
    ? {
        longest: r.longestSide ?? null,
        median: r.medianSide ?? null,
        shortest: r.shortestSide ?? null,
        weightLb: r.itemPackageWeight ?? null,
        tier: r.productSizeTier ?? null,
        fee: r.expectedFulfillmentFee ?? null,
        price: r.yourPrice ?? null,
      }
    : null;

const differs = (a: number | null, b: number | null, tol: number) => a != null && b != null && Math.abs(a - b) > tol;

/** Compare two reports' rows for the given SKUs (lowercased keys). */
export function compareReports(
  previous: ReportRef,
  previousRows: AmazonMeasuredRow[],
  current: ReportRef,
  currentRows: AmazonMeasuredRow[],
  skus: Iterable<string>,
): ReportComparison {
  const byKey = (rows: AmazonMeasuredRow[]) => new Map(rows.map((r) => [r.sku.trim().toLowerCase(), r]));
  const prev = byKey(previousRows);
  const cur = byKey(currentRows);
  const rows: ComparisonRow[] = [];
  for (const key of skus) {
    const p = prev.get(key);
    const c = cur.get(key);
    if (!p && !c) continue;
    const pm = measured(p);
    const cm = measured(c);
    const changed =
      !!pm &&
      !!cm &&
      (differs(pm.longest, cm.longest, SIDE_TOLERANCE_IN) ||
        differs(pm.median, cm.median, SIDE_TOLERANCE_IN) ||
        differs(pm.shortest, cm.shortest, SIDE_TOLERANCE_IN) ||
        differs(pm.weightLb, cm.weightLb, WEIGHT_TOLERANCE_LB) ||
        (!!pm.tier && !!cm.tier && pm.tier !== cm.tier));
    rows.push({
      sku: (c ?? p)!.sku,
      asin: (c ?? p)!.asin ?? null,
      previous: pm,
      current: cm,
      changed,
      feeChanged: differs(pm?.fee ?? null, cm?.fee ?? null, 0.004),
    });
    const row = rows[rows.length - 1];
    if (row.feeChanged && !row.changed) row.feeReason = explainFeeChange(pm!, cm!, previous.createdAt, current.createdAt);
  }
  rows.sort((a, b) => Number(b.changed) - Number(a.changed) || a.sku.localeCompare(b.sku));
  return { previous, current, rows };
}

/** Amazon's US FBA fee is lower for items priced under $10. */
export const LOW_PRICE_LIMIT = 10;

const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * Why a fee moved while Amazon's measurement stayed the same. Only the known,
 * harmless causes are named; anything else is flagged so someone looks.
 */
export function explainFeeChange(prev: Measured, cur: Measured, prevAt: string | null, curAt: string | null): FeeReason {
  const p = prev.price ?? null;
  const c = cur.price ?? null;
  if (p != null && c != null && p > 0 && c > 0 && p < LOW_PRICE_LIMIT !== c < LOW_PRICE_LIMIT) {
    return {
      explained: true,
      text:
        c < LOW_PRICE_LIMIT
          ? `Price went from ${money(p)} to ${money(c)}. Under $10 Amazon charges a lower FBA fee. No action needed.`
          : `Price went from ${money(p)} to ${money(c)}. At $10 or more Amazon charges its normal FBA fee again. No action needed.`,
    };
  }
  if (prevAt && curAt) {
    const a = auditPricingAt(new Date(prevAt));
    const b = auditPricingAt(new Date(curAt));
    if (a.peakSeason !== b.peakSeason) {
      return {
        explained: true,
        text: b.peakSeason
          ? "Amazon's holiday peak rates started (Oct 15 to Jan 14). No action needed."
          : "Amazon's holiday peak rates ended (Oct 15 to Jan 14). No action needed.",
      };
    }
    if (a.scheduleId !== b.scheduleId) {
      return { explained: true, text: `Amazon's new FBA rates started on ${b.effectiveFrom}. No action needed.` };
    }
  }
  const price =
    c == null ? "" : p != null && Math.abs(p - c) > 0.004 ? ` Price went from ${money(p)} to ${money(c)}.` : ` Price ${money(c)}.`;
  return {
    explained: false,
    text: `Same measurement, but not explained by the price or Amazon's rate dates.${price}${prevAt ? "" : " The previous report's date is unknown."} Worth a look.`,
  };
}

// --- Rendering ---------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const n2 = (n: number | null) => (n == null ? "—" : n.toFixed(2));
const when = (iso: string | null) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "time unknown");
const dims = (m: Measured | null) => (m ? `${n2(m.longest)} × ${n2(m.median)} × ${n2(m.shortest)} in` : "—");
const brief = (m: Measured | null) => (m ? `${dims(m)}<br>${n2(m.weightLb)} lb · $${n2(m.fee)}` : "not in report");

/** "Reports compared" and every product, both reports side by side. */
export function comparisonHtml(cmp: ReportComparison): string {
  const same = cmp.previous.reportId === cmp.current.reportId;
  const cell = "padding:6px 8px;border-bottom:1px solid #f0f0f0;vertical-align:top;font-size:12px";
  const head = "padding:6px 8px;border-bottom:1px solid #e4e4e7;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#71717a;text-align:left";
  const changedCount = cmp.rows.filter((r) => r.changed).length;
  const rows = cmp.rows
    .map((r) => {
      const status = r.changed
        ? `<span style="background:#fde2e2;color:#b42318;font-weight:700;padding:2px 8px;border-radius:999px">Changed</span>`
        : `<span style="background:#dcfce7;color:#166534;font-weight:700;padding:2px 8px;border-radius:999px">&#10003; Same</span>`;
      const fee = !r.feeChanged
        ? ""
        : r.feeReason?.explained
          ? `<div style="color:#52525b;margin-top:2px;max-width:220px">Fee changed. ${esc(r.feeReason.text)}</div>`
          : `<div style="color:#b42318;margin-top:2px;max-width:220px">Fee changed. ${esc(r.feeReason?.text ?? "")}</div>`;
      return `<tr><td style="${cell};font-family:ui-monospace,Consolas,Menlo,monospace;font-weight:700">${esc(r.sku)}</td><td style="${cell}">${brief(
        r.previous,
      )}</td><td style="${cell}">${brief(r.current)}</td><td style="${cell}">${status}${fee}</td></tr>`;
    })
    .join("");
  return `
<h3 style="margin:22px 0 6px;font-size:15px">Reports compared</h3>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;margin-bottom:6px">
  <tr><td style="padding:3px 12px 3px 0;color:#71717a">Previous</td><td style="padding:3px 12px 3px 0;font-family:ui-monospace,Consolas,Menlo,monospace">${esc(
    cmp.previous.reportId,
  )}</td><td style="padding:3px 0">${esc(when(cmp.previous.createdAt))}</td></tr>
  <tr><td style="padding:3px 12px 3px 0;color:#71717a">Today</td><td style="padding:3px 12px 3px 0;font-family:ui-monospace,Consolas,Menlo,monospace">${esc(
    cmp.current.reportId,
  )}</td><td style="padding:3px 0">${esc(when(cmp.current.createdAt))}</td></tr>
</table>
<p style="margin:0 0 8px;font-size:12px;color:#52525b">Amazon's "Estimated FBA fees" report (GET_FBA_ESTIMATED_FBA_FEES_TXT_DATA), US rows.${
    same ? " Amazon gave no newer report today, so this is the last comparison made." : ""
  } ${cmp.rows.length} products, ${changedCount} changed. The same table is attached as a CSV.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
  <tr><th style="${head}">SKU</th><th style="${head}">Previous report</th><th style="${head}">Today's report</th><th style="${head}"></th></tr>
  ${rows}
</table>`;
}

const csvCell = (v: string | number | null) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The same comparison as a CSV, one row per product. */
export function comparisonCsv(cmp: ReportComparison): string {
  const head = [
    "sku",
    "asin",
    "status",
    `prev_report_${cmp.previous.reportId}_longest_in`,
    "prev_median_in",
    "prev_shortest_in",
    "prev_weight_lb",
    "prev_size_tier",
    "prev_fba_fee",
    `today_report_${cmp.current.reportId}_longest_in`,
    "today_median_in",
    "today_shortest_in",
    "today_weight_lb",
    "today_size_tier",
    "today_fba_fee",
    "fee_change_reason",
  ];
  const side = (m: Measured | null) =>
    m ? [m.longest, m.median, m.shortest, m.weightLb, m.tier, m.fee] : [null, null, null, null, null, null];
  const lines = cmp.rows.map((r) =>
    [r.sku, r.asin, r.changed ? "changed" : "same", ...side(r.previous), ...side(r.current), r.feeReason?.text ?? null].map(csvCell).join(","),
  );
  return [
    `# Previous report ${cmp.previous.reportId} created ${cmp.previous.createdAt ?? "?"}; today's report ${cmp.current.reportId} created ${cmp.current.createdAt ?? "?"}`,
    head.join(","),
    ...lines,
  ].join("\r\n");
}
