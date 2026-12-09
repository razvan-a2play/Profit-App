// Pure change detection for Amazon's measurements, kept apart from I/O so it
// can be tested. Compares the newest fee report's measurement for each SKU with
// the last one an alert was sent on (the baseline), and describes what changed
// against the real box in the Product Library.

import type { AuditFinding, Sides } from "@platform/calc";
import { fixCp1252 } from "./cp1252";

/** Amazon's measurement of one SKU as last alerted on. */
export interface BaselineEntry {
  sides: Sides | null;
  weightLb: number | null;
  tier: string | null;
  fee: number | null;
  /** The fee report it came from, and when Amazon produced it. */
  reportId: string;
  seenAt: string;
}

export type Baseline = Record<string, BaselineEntry>;

/** Amazon rounds to a tenth of an inch and a hundredth of a pound. */
export const SIDE_TOLERANCE_IN = 0.05;
export const WEIGHT_TOLERANCE_LB = 0.01;
/**
 * Comparing Amazon with the box needs more slack than comparing two Amazon
 * reports: the box is converted from cm/kg and Amazon rounds, so 0.15 lb
 * against a 0.16 lb box is the same box.
 */
const BOX_SIDE_SLACK_IN = 0.1;
const BOX_WEIGHT_SLACK_LB = 0.02;

/** "dimensions", "dimensions and weight", "dimensions, weight and size tier". */
const listOf = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const whatChanged = (c: MeasurementChange) =>
  listOf([c.sidesChanged && "dimensions", c.weightChanged && "weight", c.tierChanged && "size tier"].filter(Boolean) as string[]);

export type Verdict =
  /** Amazon now bills more than the real box warrants. */
  | "now_overcharged"
  /** Billed above the box, but inside Amazon's measuring tolerance: not disputable. */
  | "now_variance"
  /** Amazon's measurement is bigger than the box but the fee is still right. */
  | "now_larger"
  /** Amazon's measurement now agrees with the box. */
  | "now_matches"
  /** Amazon measured it smaller than the box - cheaper, but a re-measure could raise it. */
  | "now_smaller"
  /** No box measurement in the Library to compare with. */
  | "no_box";

export interface MeasurementChange {
  sku: string;
  /** From Amazon's fee report, for the email header. */
  listing?: { asin?: string; fnsku?: string; productName?: string };
  before: BaselineEntry;
  now: BaselineEntry;
  sidesChanged: boolean;
  weightChanged: boolean;
  tierChanged: boolean;
  /** The real box, from the Product Library. */
  realSides: Sides | null;
  realWeightLb: number | null;
  correctTier: string | null;
  correctFee: number | null;
  /** Amazon's fee minus the correct fee, per unit (positive = overcharge). */
  overPerUnit: number;
  unitsPerYear: number | null;
  overPerYear: number | null;
  verdict: Verdict;
}

const sidesDiffer = (a: Sides | null, b: Sides | null) =>
  !!a &&
  !!b &&
  (Math.abs(a.longest - b.longest) > SIDE_TOLERANCE_IN ||
    Math.abs(a.median - b.median) > SIDE_TOLERANCE_IN ||
    Math.abs(a.shortest - b.shortest) > SIDE_TOLERANCE_IN);

const weightDiffers = (a: number | null, b: number | null) =>
  a != null && b != null && Math.abs(a - b) > WEIGHT_TOLERANCE_LB;

/** Amazon's side of a finding, as a baseline entry. */
export function entryOf(f: AuditFinding, reportId: string, seenAt: string): BaselineEntry | null {
  if (!f.amazonSides && f.amazonWeightLb == null) return null;
  return {
    sides: f.amazonSides ?? null,
    weightLb: f.amazonWeightLb ?? null,
    tier: f.amazonTier ?? null,
    fee: f.amazonFee ?? null,
    reportId,
    seenAt,
  };
}

function verdictOf(f: AuditFinding, now: BaselineEntry): Verdict {
  if (!f.realSides || f.realWeightLb == null) return "no_box";
  // Follow the audit's own judgement: only an overcharge is disputable.
  if (f.status === "overcharge") return "now_overcharged";
  if (f.status === "measurement_variance" || f.feeDeltaPerUnit > 0.004) return "now_variance";
  // Amazon charges less than the box would cost: say so, whichever way the
  // individual measurements lean (it can be longer but lighter).
  if (f.feeDeltaPerUnit < -0.004) return "now_smaller";
  const bigger =
    (now.sides &&
      (now.sides.longest - f.realSides.longest > BOX_SIDE_SLACK_IN ||
        now.sides.median - f.realSides.median > BOX_SIDE_SLACK_IN ||
        now.sides.shortest - f.realSides.shortest > BOX_SIDE_SLACK_IN)) ||
    (now.weightLb != null && now.weightLb - f.realWeightLb > BOX_WEIGHT_SLACK_LB);
  if (bigger) return "now_larger";
  const smaller =
    (now.sides &&
      (f.realSides.longest - now.sides.longest > BOX_SIDE_SLACK_IN ||
        f.realSides.median - now.sides.median > BOX_SIDE_SLACK_IN ||
        f.realSides.shortest - now.sides.shortest > BOX_SIDE_SLACK_IN)) ||
    (now.weightLb != null && f.realWeightLb - now.weightLb > BOX_WEIGHT_SLACK_LB);
  return smaller ? "now_smaller" : "now_matches";
}

/**
 * Compare a fresh audit with the baseline. A SKU seen for the first time joins
 * the baseline silently - there is nothing to compare it with. A fee change on
 * its own is not a re-measure (rates change on dates; boxes don't), so it never
 * raises an alert, but the baseline keeps the newest fee.
 */
export function detectMeasurementChanges(
  baseline: Baseline,
  findings: AuditFinding[],
  reportId: string,
  seenAt: string,
): { changes: MeasurementChange[]; baseline: Baseline; added: string[] } {
  const next: Baseline = { ...baseline };
  const changes: MeasurementChange[] = [];
  const added: string[] = [];

  for (const f of findings) {
    const key = f.sku.trim().toLowerCase();
    const now = entryOf(f, reportId, seenAt);
    if (!now) continue;
    const before = baseline[key];
    next[key] = now;
    if (!before) {
      added.push(f.sku);
      continue;
    }
    const sidesChanged = sidesDiffer(before.sides, now.sides);
    const weightChanged = weightDiffers(before.weightLb, now.weightLb);
    const tierChanged = !!before.tier && !!now.tier && before.tier !== now.tier;
    if (!sidesChanged && !weightChanged && !tierChanged) continue;

    const overPerUnit = Math.round(f.feeDeltaPerUnit * 100) / 100;
    const unitsPerYear = f.unitsSold ?? null;
    changes.push({
      sku: f.sku,
      before,
      now,
      sidesChanged,
      weightChanged,
      tierChanged,
      realSides: f.realSides ?? null,
      realWeightLb: f.realWeightLb ?? null,
      correctTier: f.correctTier ?? null,
      correctFee: f.correctFee ?? null,
      overPerUnit,
      unitsPerYear,
      overPerYear: unitsPerYear != null && overPerUnit > 0 ? Math.round(overPerUnit * unitsPerYear) : null,
      verdict: verdictOf(f, now),
    });
  }

  const rank: Record<Verdict, number> = { now_overcharged: 0, now_variance: 1, now_larger: 2, now_smaller: 3, no_box: 4, now_matches: 5 };
  changes.sort((a, b) => rank[a.verdict] - rank[b.verdict] || (b.overPerYear ?? 0) - (a.overPerYear ?? 0));
  return { changes, baseline: next, added };
}

// --- Email ------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dims = (s: Sides | null) => (s ? `${s.longest.toFixed(1)} × ${s.median.toFixed(1)} × ${s.shortest.toFixed(1)} in` : "—");
const lb = (w: number | null) => (w == null ? "—" : `${w.toFixed(2)} lb`);
const usd = (n: number | null) => (n == null ? "—" : `$${n.toFixed(2)}`);

export const VERDICT_TEXT: Record<Verdict, string> = {
  now_overcharged: "Overcharged. Open a case with Amazon.",
  now_variance: "Charged more, but too close to dispute. Check your box.",
  now_larger: "Fee is correct. No action needed.",
  now_matches: "Matches your box. No action needed.",
  now_smaller: "You pay less. No action needed.",
  no_box: "No box in the Product Library. Add one.",
};

export function changeSubject(changes: MeasurementChange[]): string {
  const over = changes.filter((c) => c.verdict === "now_overcharged").length;
  const n = changes.length;
  // Name the SKUs, so the inbox line alone says which products.
  const skus = changes.slice(0, 4).map((c) => c.sku).join(", ") + (n > 4 ? ` +${n - 4} more` : "");
  return over > 0
    ? `Amazon re-measured ${skus}: ${over} now billed above your box`
    : `Amazon re-measured ${skus}`;
}

/** "UsSmallStandardSize" → "Small standard-size"; calc labels pass through. */
const tierName = (t: string | null) =>
  t == null
    ? "—"
    : t.startsWith("Us")
      ? t
          .slice(2)
          .replace(/([a-z])([A-Z])/g, "$1 $2")
          .toLowerCase()
          .replace(/^./, (c) => c.toUpperCase())
          .replace(/ size$/, "-size")
      : t;
const cuft = (s: Sides | null) => (s ? (s.longest * s.median * s.shortest) / 1728 : null);
const inch = (n: number | undefined) => (n == null ? "—" : `${n.toFixed(2)} in`);

const VERDICT_STYLE: Record<Verdict, { bg: string; border: string }> = {
  now_overcharged: { bg: "#fdecec", border: "#e5484d" },
  now_variance: { bg: "#fff7e6", border: "#f5a524" },
  now_larger: { bg: "#fff7e6", border: "#f5a524" },
  now_matches: { bg: "#eaf7ee", border: "#30a46c" },
  now_smaller: { bg: "#eef4ff", border: "#3e7bfa" },
  no_box: { bg: "#f4f4f5", border: "#a1a1aa" },
};

/**
 * One card per SKU in the shape of a marketplace-tool alert: the product, what
 * changed, Amazon before and after with the changed values highlighted - and
 * then what a marketplace tool can't show: your real box, the fee it should
 * cost, and what to do. Inline styles and tables only, so mail clients keep it.
 */
export function changeEmailHtml(changes: MeasurementChange[], auditorUrl: string, appendix = ""): string {
  const red = "background:#fde2e2;color:#b42318;font-weight:600";
  const green = "background:#dcfce7;color:#166534;font-weight:600";
  const th =
    "padding:7px 6px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#71717a;text-align:right;border-bottom:1px solid #e4e4e7";
  const td = "padding:7px 6px;border-bottom:1px solid #f0f0f0;text-align:right";
  const label = "padding:7px 6px;border-bottom:1px solid #f0f0f0;color:#52525b";
  const sub = "text-transform:none;letter-spacing:0;font-weight:normal";
  const n = changes.length;

  const cards = changes.map((c) => {
    const b = c.before;
    const a = c.now;
    const sideCh = (k: keyof Sides) =>
      // Highlight any visible difference; the alert itself needs SIDE_TOLERANCE_IN.
      !!b.sides && !!a.sides && Math.abs(b.sides[k] - a.sides[k]) >= 0.005;
    const feeCh = b.fee != null && a.fee != null && Math.abs(b.fee - a.fee) > 0.004;
    const vb = cuft(b.sides);
    const va = cuft(a.sides);
    const vbox = cuft(c.realSides);
    const volCh = vb != null && va != null && Math.abs(va - vb) / vb >= 0.01;
    const mark = (style: string, on: boolean, v: string) =>
      `<span style="${on ? style : ""};padding:1px 4px;border-radius:3px">${v}</span>`;
    const row = (name: string, before: string, after: string, box: string, changed: boolean) =>
      `<tr><td style="${label}">${name}</td><td style="${td}">${mark(red, changed, before)}</td><td style="${td}">${mark(
        green,
        changed,
        after,
      )}</td><td style="${td};background:#fafafa">${box}</td></tr>`;
    const st = VERDICT_STYLE[c.verdict];
    const money =
      c.overPerUnit > 0.004
        ? `<div style="font-size:15px;font-weight:600;margin-bottom:4px">${usd(c.overPerUnit)}/unit over${
            c.overPerYear != null ? ` · ~$${c.overPerYear.toLocaleString("en-US")}/year` : ""
          }</div>`
        : "";
    // SKU and ASIN lead: they are what you search Seller Central and the
    // Library by. The listing title follows, smaller.
    const idTag = (labelText: string, value: string) =>
      `<span style="display:inline-block;margin:0 14px 4px 0;white-space:nowrap"><span style="font-size:11px;letter-spacing:.06em;color:#71717a;font-weight:600">${labelText}</span> <span style="font-size:20px;font-weight:700;color:#18181b;font-family:ui-monospace,Consolas,Menlo,monospace">${esc(
        value,
      )}</span></span>`;
    const ids = idTag("SKU", c.sku) + (c.listing?.asin ? idTag("ASIN", c.listing.asin) : "");
    // The fee, before → now, with a badge: the one line that says whether this
    // re-measure changed what Amazon charges.
    const feeDelta = b.fee != null && a.fee != null ? Math.round((a.fee - b.fee) * 100) / 100 : null;
    const badge = (bg: string, fg: string, text: string) =>
      `<span style="display:inline-block;background:${bg};color:${fg};font-size:13px;font-weight:700;padding:3px 9px;border-radius:999px;margin-left:10px;vertical-align:middle">${text}</span>`;
    const yearly =
      feeDelta != null && c.unitsPerYear != null && Math.abs(feeDelta) >= 0.01
        ? ` · ${feeDelta > 0 ? "+" : "−"}$${Math.round(Math.abs(feeDelta) * c.unitsPerYear).toLocaleString("en-US")}/year`
        : "";
    const feeBadge =
      feeDelta == null
        ? ""
        : feeDelta >= 0.01
          ? badge("#fde2e2", "#b42318", `▲ +${usd(feeDelta)}/unit${yearly}`)
          : feeDelta <= -0.01
            ? badge("#dcfce7", "#166534", `▼ −${usd(-feeDelta)}/unit${yearly}`)
            : badge("#dcfce7", "#166534", "No change");
    const feeLine = `<div style="font-size:18px;font-weight:600;color:#18181b"><span style="font-size:11px;letter-spacing:.06em;color:#71717a;font-weight:600;margin-right:8px">FBA FEE</span>${usd(
      b.fee,
    )} <span style="color:#a1a1aa">→</span> ${usd(a.fee)}${feeBadge}</div>`;
    const what = whatChanged(c);
    const title = what.charAt(0).toUpperCase() + what.slice(1) + " changed";
    return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e4e4e7;border-radius:8px;margin:0 0 20px;border-collapse:separate">
  <tr><td style="padding:12px 16px;border-bottom:1px solid #e4e4e7">
    <span style="color:#e5484d">&#9679;</span> <strong>${esc(title)}</strong>
    <div style="color:#71717a;font-size:12px;margin-top:2px">Amazon report of ${esc(a.seenAt.slice(0, 10))}</div>
  </td></tr>
  <tr><td style="padding:14px 16px 4px">
    <div>${ids}</div>
    ${
      c.listing?.productName
        ? `<div style="font-size:13px;color:#52525b;margin-top:2px">${esc(fixCp1252(c.listing.productName))}</div>`
        : ""
    }
  </td></tr>
  <tr><td style="padding:12px 16px 0">${feeLine}</td></tr>
  <tr><td style="padding:10px 16px">
    <div style="background:${st.bg};border-left:4px solid ${st.border};padding:10px 12px;border-radius:4px">
      ${money}<div>${esc(VERDICT_TEXT[c.verdict])}</div>
    </div>
  </td></tr>
  <tr><td style="padding:0 16px 14px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px">
      <tr><th style="${th};text-align:left"></th><th style="${th}">Amazon before<br><span style="${sub}">${esc(
        b.seenAt.slice(0, 10),
      )}</span></th><th style="${th}">Amazon now<br><span style="${sub}">${esc(
        a.seenAt.slice(0, 10),
      )}</span></th><th style="${th};background:#fafafa">Your box<br><span style="${sub}">Product Library</span></th></tr>
      ${row("Size tier", esc(tierName(b.tier)), esc(tierName(a.tier)), esc(tierName(c.correctTier)), c.tierChanged)}
      ${row("FBA fee", usd(b.fee), usd(a.fee), usd(c.correctFee), feeCh)}
      ${row(
        "Volume",
        vb == null ? "—" : `${vb.toFixed(3)} ft³`,
        va == null ? "—" : `${va.toFixed(3)} ft³`,
        vbox == null ? "—" : `${vbox.toFixed(3)} ft³`,
        volCh,
      )}
      ${row("Longest side", inch(b.sides?.longest), inch(a.sides?.longest), inch(c.realSides?.longest), sideCh("longest"))}
      ${row("Median side", inch(b.sides?.median), inch(a.sides?.median), inch(c.realSides?.median), sideCh("median"))}
      ${row("Shortest side", inch(b.sides?.shortest), inch(a.sides?.shortest), inch(c.realSides?.shortest), sideCh("shortest"))}
      ${row("Weight", lb(b.weightLb), lb(a.weightLb), lb(c.realWeightLb), c.weightChanged)}
    </table>
    ${
      volCh
        ? `<p style="margin:8px 0 0;font-size:12px;color:#52525b">Storage cost ${va! > vb! ? "up" : "down"} ${Math.abs(
            ((va! - vb!) / vb!) * 100,
          ).toFixed(1)}%.</p>`
        : ""
    }
  </td></tr>
</table>`;
  });

  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#18181b;max-width:720px">
<div style="background:#2f6fd6;color:#fff;text-align:center;padding:12px;border-radius:6px;font-weight:600;margin-bottom:18px">Amazon re-measured ${n} product${n === 1 ? "" : "s"}</div>
${cards.join("\n")}
${appendix}
<p style="color:#71717a;font-size:12px">Open the fee auditor: <a href="${esc(auditorUrl)}">${esc(auditorUrl)}</a> — click a SKU for its weekly measurement history.</p>
</div>`;
}

// --- Daily status email (no re-measures, or the check couldn't run) ----------

export interface DailyStatus {
  kind: "no_changes" | "no_new_report" | "failed";
  /** Products whose measurement is being watched. */
  checked: number;
  /** When Amazon produced the report compared (ISO). */
  reportCreatedAt?: string | null;
  /** Why the check failed, for kind "failed". */
  reason?: string;
}

const when = (iso: string | null | undefined) =>
  iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "an unknown time";

export function dailyStatusSubject(s: DailyStatus): string {
  return s.kind === "failed"
    ? "Measurement check couldn't run today"
    : `No re-measures today · ${s.checked} products checked`;
}

/** The daily email when nothing changed, so silence never means "didn't run". */
export function dailyStatusEmailHtml(s: DailyStatus, auditorUrl: string, appendix = ""): string {
  const ok = s.kind !== "failed";
  const banner = ok
    ? `<div style="background:#dcfce7;color:#166534;text-align:center;padding:12px;border-radius:6px;font-weight:700;margin-bottom:18px">&#10003; No re-measures today</div>`
    : `<div style="background:#fff7e6;color:#92400e;text-align:center;padding:12px;border-radius:6px;font-weight:700;margin-bottom:18px">Today's check couldn't run</div>`;
  const body =
    s.kind === "no_changes"
      ? `<p>Amazon's fee report of ${esc(when(s.reportCreatedAt))} measures all <strong>${s.checked} products</strong> the same as before: dimensions, weight and size tier unchanged. No action needed.</p>`
      : s.kind === "no_new_report"
        ? `<p>Amazon hasn't published a newer fee report than ${esc(when(s.reportCreatedAt))}, so nothing could have changed. All <strong>${s.checked} products</strong> stay as last measured. No action needed.</p>`
        : `<p>${esc(s.reason ?? "Unknown error.")}</p><p>Nothing was compared today. If this repeats, check that the gateway and the fee auditor are running.</p>`;
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#18181b;max-width:720px">
${banner}
${body}
${appendix}
<p style="color:#71717a;font-size:12px">Open the fee auditor: <a href="${esc(auditorUrl)}">${esc(auditorUrl)}</a></p>
</div>`;
}
