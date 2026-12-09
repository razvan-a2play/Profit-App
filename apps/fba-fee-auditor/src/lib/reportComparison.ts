// Two Amazon fee reports side by side, per SKU, so the person reading an alert
// can check the comparison themselves: which reports, and every number.

import type { AmazonMeasuredRow } from "@platform/calc";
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
  }
  rows.sort((a, b) => Number(b.changed) - Number(a.changed) || a.sku.localeCompare(b.sku));
  return { previous, current, rows };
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
      const fee = r.feeChanged ? `<div style="color:#b42318;margin-top:2px">fee changed</div>` : "";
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
  ];
  const side = (m: Measured | null) =>
    m ? [m.longest, m.median, m.shortest, m.weightLb, m.tier, m.fee] : [null, null, null, null, null, null];
  const lines = cmp.rows.map((r) =>
    [r.sku, r.asin, r.changed ? "changed" : "same", ...side(r.previous), ...side(r.current)].map(csvCell).join(","),
  );
  return [
    `# Previous report ${cmp.previous.reportId} created ${cmp.previous.createdAt ?? "?"}; today's report ${cmp.current.reportId} created ${cmp.current.createdAt ?? "?"}`,
    head.join(","),
    ...lines,
  ].join("\r\n");
}
