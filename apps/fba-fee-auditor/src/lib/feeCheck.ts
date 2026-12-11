// Daily fee check: for every SKU in Amazon's fee report, the FBA fee Amazon
// charges against the fee the Product Library box should cost. Built from the
// audit's findings, so it says exactly what the Fee Audit page says.

import type { AuditFinding, Sides } from "@platform/calc";

export type FeeCheckStatus = "overcharge" | "measurement_variance" | "undercharge" | "ok" | "missing_measurement";

export interface FeeCheckRow {
  sku: string;
  asin: string | null;
  status: FeeCheckStatus;
  amazonFee: number | null;
  boxFee: number | null;
  /** Amazon minus box, per unit. Positive = Amazon charges more. */
  deltaPerUnit: number;
  unitsPerYear: number | null;
  /** deltaPerUnit x units a year, when units are known. */
  perYear: number | null;
  /** What a ClickUp task needs to stand on its own (older saved runs have none). */
  amazonSides?: Sides | null;
  amazonWeightLb?: number | null;
  amazonTier?: string | null;
  boxSides?: Sides | null;
  boxWeightLb?: number | null;
  boxTier?: string | null;
}

export interface FeeCheck {
  reportId: string;
  reportCreatedAt: string | null;
  rows: FeeCheckRow[];
  counts: Record<FeeCheckStatus, number>;
  /** Over-charged + variance money a year (what Amazon bills above the box). */
  overPerYear: number;
}

const ORDER: Record<FeeCheckStatus, number> = {
  overcharge: 0,
  measurement_variance: 1,
  undercharge: 2,
  missing_measurement: 3,
  ok: 4,
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildFeeCheck(findings: AuditFinding[], reportId: string, reportCreatedAt: string | null): FeeCheck {
  const rows: FeeCheckRow[] = findings
    .filter((f) => f.status !== "missing_amazon")
    .map((f) => {
      const units = f.unitsSold != null && f.unitsSold > 0 ? f.unitsSold : null;
      const delta = f.amazonFee != null && f.correctFee != null ? r2(f.amazonFee - f.correctFee) : 0;
      return {
        sku: f.sku,
        asin: f.asin ?? null,
        status: f.status as FeeCheckStatus,
        amazonFee: f.amazonFee ?? null,
        boxFee: f.status === "missing_measurement" ? null : (f.correctFee ?? null),
        deltaPerUnit: delta,
        unitsPerYear: units,
        perYear: units != null ? Math.round(delta * units) : null,
        amazonSides: f.amazonSides ?? null,
        amazonWeightLb: f.amazonWeightLb ?? null,
        amazonTier: f.amazonTier ?? null,
        boxSides: f.realSides ?? null,
        boxWeightLb: f.realWeightLb ?? null,
        boxTier: f.correctTier ?? null,
      };
    })
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.perYear ?? 0) - (a.perYear ?? 0) || a.sku.localeCompare(b.sku));
  const counts = { overcharge: 0, measurement_variance: 0, undercharge: 0, ok: 0, missing_measurement: 0 };
  for (const r of rows) counts[r.status]++;
  const overPerYear = rows
    .filter((r) => (r.status === "overcharge" || r.status === "measurement_variance") && r.perYear != null && r.perYear > 0)
    .reduce((t, r) => t + (r.perYear ?? 0), 0);
  return { reportId, reportCreatedAt, rows, counts, overPerYear };
}

/** Short subject suffix, empty when every fee matches. */
export function feeCheckSubjectPart(fc: FeeCheck | null): string {
  if (!fc) return "";
  const n = fc.counts.overcharge + fc.counts.measurement_variance;
  return n ? ` · ${n} fee${n === 1 ? "" : "s"} above your box` : "";
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const usd = (n: number) => `$${n.toFixed(2)}`;
const num = (n: number) => Math.round(n).toLocaleString("en-US");

const PILL: Record<FeeCheckStatus, { text: string; bg: string; fg: string }> = {
  overcharge: { text: "Overcharged", bg: "#fee2e2", fg: "#b91c1c" },
  measurement_variance: { text: "Above box", bg: "#fef3c7", fg: "#92400e" },
  undercharge: { text: "Below box", bg: "#dcfce7", fg: "#166534" },
  missing_measurement: { text: "No box", bg: "#f4f4f5", fg: "#52525b" },
  ok: { text: "✓ Same", bg: "#dcfce7", fg: "#166534" },
};
const pill = (s: FeeCheckStatus) =>
  `<span style="display:inline-block;padding:2px 9px;border-radius:999px;background:${PILL[s].bg};color:${PILL[s].fg};font-size:12px;font-weight:600;white-space:nowrap">${PILL[s].text}</span>`;

const TD = "padding:6px 8px;border-bottom:1px solid #eee;vertical-align:top";
const TH = "padding:6px 8px;text-align:left;font-size:11px;color:#71717a;text-transform:uppercase;letter-spacing:.03em;border-bottom:1px solid #e4e4e7";

/** The email section. Lists every SKU whose fee doesn't match; the rest is a count (all of it is in the CSV). */
export function feeCheckHtml(fc: FeeCheck): string {
  const c = fc.counts;
  // Fee mismatches get a row each; SKUs with no box (mostly bundles) one line.
  const off = fc.rows.filter((r) => r.status !== "ok" && r.status !== "missing_measurement");
  const noBox = fc.rows.filter((r) => r.status === "missing_measurement");
  const over = c.overcharge + c.measurement_variance;
  const head =
    over > 0
      ? `<div style="font-size:14px;font-weight:700;color:#b91c1c">${over} SKU${over === 1 ? "" : "s"} charged above your box${
          fc.overPerYear > 0 ? ` · ~${usd(fc.overPerYear).replace(/\.\d+$/, "")}/year` : ""
        }</div>`
      : `<div style="font-size:14px;font-weight:700;color:#15803d">✓ No SKU is charged above your box</div>`;
  const parts = [
    `${num(c.ok)} match`,
    c.overcharge ? `${c.overcharge} overcharged` : "",
    c.measurement_variance ? `${c.measurement_variance} above box` : "",
    c.undercharge ? `${c.undercharge} below box` : "",
    c.missing_measurement ? `${c.missing_measurement} with no box in the Library` : "",
  ].filter(Boolean);
  const rows = off
    .map(
      (r) => `<tr>
<td style="${TD}"><span style="font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700">${esc(r.sku)}</span><br><span style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;color:#52525b">${esc(r.asin ?? "")}</span></td>
<td style="${TD};text-align:right">${r.amazonFee != null ? usd(r.amazonFee) : "—"}</td>
<td style="${TD};text-align:right">${r.boxFee != null ? usd(r.boxFee) : "—"}</td>
<td style="${TD};text-align:right;white-space:nowrap;${r.deltaPerUnit > 0.004 ? "color:#b91c1c;font-weight:600" : r.deltaPerUnit < -0.004 ? "color:#15803d" : ""}">${
        r.boxFee == null ? "—" : `${r.deltaPerUnit > 0 ? "+" : ""}${usd(r.deltaPerUnit)}${r.perYear ? `<br><span style="font-size:11px;font-weight:400">${r.perYear > 0 ? "+" : "−"}~$${num(Math.abs(r.perYear))}/yr</span>` : ""}`
      }</td>
<td style="${TD}">${pill(r.status)}</td>
</tr>`,
    )
    .join("");
  return `<div style="margin:20px 0 0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b">
<h3 style="font-size:15px;margin:0 0 6px">Amazon's FBA fee vs your Library box</h3>
${head}
<p style="font-size:12px;color:#71717a;margin:4px 0 8px">${fc.rows.length} SKUs in report ${esc(fc.reportId)}: ${parts.join(", ")}. The box fee is what the approved Library box costs at Amazon's rates for the report date.</p>
${
  off.length
    ? `<table style="border-collapse:collapse;width:100%;font-size:13px">
<tr><th style="${TH}">SKU / ASIN</th><th style="${TH};text-align:right">Amazon fee</th><th style="${TH};text-align:right">Box fee</th><th style="${TH};text-align:right">Difference</th><th style="${TH}"></th></tr>
${rows}
</table>`
    : ""
}
${
  noBox.length
    ? `<p style="font-size:12px;color:#71717a;margin:8px 0 0">No box in the Library, so no fee to compare (${noBox.length}): ${noBox
        .map((r) => `<span style="font-family:ui-monospace,Menlo,Consolas,monospace">${esc(r.sku)}</span>`)
        .join(", ")}</p>`
    : ""
}
</div>`;
}

export function feeCheckCsv(fc: FeeCheck): string {
  const head = "sku,asin,status,amazon_fee,box_fee,difference_per_unit,units_per_year,difference_per_year";
  const lines = fc.rows.map((r) =>
    [r.sku, r.asin ?? "", r.status, r.amazonFee ?? "", r.boxFee ?? "", r.deltaPerUnit, r.unitsPerYear ?? "", r.perYear ?? ""].join(","),
  );
  return [head, ...lines].join("\r\n") + "\r\n";
}

/**
 * The whole subject, led by one status mark so the inbox line alone says
 * whether all is well: ✅ nothing to do, ⚠️ worth a look, 🔴 act or check.
 */
export function statusSubject(
  base: string,
  s: { failed?: boolean; remeasured?: number; nowOverBox?: number },
  fc: FeeCheck | null,
): string {
  const feesOver = fc ? fc.counts.overcharge + fc.counts.measurement_variance : 0;
  const mark =
    s.failed || (s.nowOverBox ?? 0) > 0 || (fc?.counts.overcharge ?? 0) > 0
      ? "🔴"
      : (s.remeasured ?? 0) > 0 || feesOver > 0
        ? "⚠️"
        : "✅";
  return `${mark} ${base}${feeCheckSubjectPart(fc)}`;
}
