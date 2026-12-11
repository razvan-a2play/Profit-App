// Measurement-change alerts: when Amazon re-measures a product (dimensions,
// weight or size tier), email a comparison with the real box.
//
// The gateway asks Amazon for a fresh fee report once a day and then calls
// POST /api/measurement-alerts/check. This module never requests a report
// itself - Amazon allows about one every few hours, and the audit page needs
// that allowance too. It reads the newest finished report, and only one it
// hasn't checked before.
//
// It keeps its own baseline (the measurement last alerted on) in
// .data/measurement-alerts.json, separate from the snapshot history, so a
// manual audit run in between can't swallow a change.

import fs from "node:fs";
import path from "node:path";
import { auditFeeReport } from "@platform/calc";
import { fetchRealMeasurements, fetchHazmatFlags, fetchActiveSkus, fetchProductIndex } from "@/lib/productLibrary";
import { findLatestDoneReport, fetchFeesRows, reportCreatedTime } from "@/lib/amazonReport";
import type { AmazonMeasuredRow } from "@platform/calc";
import { storeFeeReport } from "@/lib/feeReportCache";
import { recordSnapshots } from "@/lib/measurementHistory";
import { fetchAnnualUnits } from "@/lib/annualUnits";
import { getSippCertified, getSippReportedSkus, sippStatusOf } from "@/lib/sippCertification";
import { sendMail, type MailAttachment } from "@/lib/mailer";
import { compareReports, comparisonHtml, comparisonCsv, type ReportComparison } from "@/lib/reportComparison";
import { saveRun, runIdFor } from "@/lib/measurementRuns";
import { buildFeeCheck, feeCheckCsv, feeCheckHtml, statusSubject, type FeeCheck } from "@/lib/feeCheck";
import { clickUpClient, clickUpTasksHtml, loadTaskStore, syncClickUpTasks, type TaskEvent } from "@/lib/clickupTasks";
import {
  detectMeasurementChanges,
  changeEmailHtml,
  changeSubject,
  dailyStatusSubject,
  dailyStatusEmailHtml,
  type DailyStatus,
  type Baseline,
  type MeasurementChange,
} from "@/lib/measurementChanges";

const FILE = path.join(process.cwd(), ".data", "measurement-alerts.json");

export interface MeasurementAlertSettings {
  email: string;
  enabled: boolean;
}

export interface MeasurementCheckResult {
  ranAt: string;
  outcome: "alerted" | "no_changes" | "baseline_set" | "no_new_report" | "no_report" | "disabled" | "error";
  message: string;
  reportId?: string;
  reportCreatedAt?: string | null;
  changes?: MeasurementChange[];
  emailed?: boolean;
  emailError?: string;
  /** The saved run: /measurement-checks/<runId>. */
  runId?: string;
}

interface Store extends MeasurementAlertSettings {
  lastReportId: string | null;
  /** The report compared before lastReportId, for the side-by-side table. */
  previousReportId?: string | null;
  baseline: Baseline;
  lastResult: MeasurementCheckResult | null;
}

function load(): Store {
  try {
    const s = JSON.parse(fs.readFileSync(FILE, "utf8")) as Partial<Store>;
    return {
      email: s.email ?? "",
      enabled: s.enabled ?? false,
      lastReportId: s.lastReportId ?? null,
      previousReportId: s.previousReportId ?? null,
      baseline: s.baseline ?? {},
      lastResult: s.lastResult ?? null,
    };
  } catch {
    return { email: "", enabled: false, lastReportId: null, baseline: {}, lastResult: null };
  }
}

function save(s: Store) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(s, null, 2));
}

/** Settings plus what the last check found, for the UI. The baseline stays server-side. */
export function getMeasurementAlertState() {
  const s = load();
  return {
    email: s.email,
    enabled: s.enabled,
    lastReportId: s.lastReportId,
    trackedSkus: Object.keys(s.baseline).length,
    lastResult: s.lastResult,
    clickUp: clickUpState(),
  };
}

function clickUpState() {
  let raised = 0;
  try {
    raised = Object.values(loadTaskStore().tasks).filter((t) => !t.resolvedAt).length;
  } catch {
    // A damaged file shows up in the next check's result.
  }
  return { configured: clickUpClient() != null, raised };
}

export function saveMeasurementAlertSettings(input: Partial<MeasurementAlertSettings>) {
  const s = load();
  if (typeof input.email === "string") s.email = input.email.trim();
  if (typeof input.enabled === "boolean") s.enabled = input.enabled;
  save(s);
  return getMeasurementAlertState();
}

/** Both reports' rows for the products watched, or null if either can't be read. */
async function loadComparison(
  previousId: string,
  current: { reportId: string; createdAt: string | null; rows?: AmazonMeasuredRow[] },
  skus: string[],
): Promise<ReportComparison | null> {
  try {
    const [prev, cur, prevAt] = await Promise.all([
      fetchFeesRows(previousId),
      current.rows ? Promise.resolve({ ready: true, rows: current.rows }) : fetchFeesRows(current.reportId),
      reportCreatedTime(previousId),
    ]);
    if (!prev.ready || !cur.ready) return null;
    return compareReports(
      { reportId: previousId, createdAt: prevAt },
      prev.rows,
      { reportId: current.reportId, createdAt: current.createdAt },
      cur.rows,
      skus,
    );
  } catch {
    return null;
  }
}

/**
 * Audit one fee report against the Library: Amazon's fee and measurement next
 * to what the approved box should cost, for every SKU not archived.
 */
async function auditReport(rows: AmazonMeasuredRow[], createdAt: string, origin: string) {
  const [library, hazmat, activeSkus, productIndex, annualUnits] = await Promise.all([
    fetchRealMeasurements(),
    fetchHazmatFlags(),
    fetchActiveSkus(),
    fetchProductIndex(),
    fetchAnnualUnits(origin),
  ]);
  const certified = getSippCertified();
  const reported = getSippReportedSkus();
  for (const m of library.measurements) {
    const key = m.sku.trim().toLowerCase();
    m.hazmat = hazmat.flags[key] ?? false;
    m.sippCertified = sippStatusOf(key, certified, reported);
    if (annualUnits[key] != null) m.unitsSold = annualUnits[key];
  }
  // Every product Amazon reports, except ones archived in the Library. A
  // listing with no box in the Library still alerts - Amazon re-measuring it
  // is worth knowing - it just has nothing to compare with.
  const archived = (sku: string) => {
    const k = sku.trim().toLowerCase();
    return !!productIndex[k] && !activeSkus.has(k);
  };
  return auditFeeReport(
    rows.filter((r) => !archived(r.sku)),
    library.measurements.filter((m) => !archived(m.sku)),
    new Date(createdAt),
    { detectHazmatMischarge: hazmat.available },
  );
}

/** The fee check for a report, or null if it can't be read or audited. */
async function feeCheckFor(reportId: string, createdAt: string | null, origin: string, rows?: AmazonMeasuredRow[]): Promise<FeeCheck | null> {
  try {
    const got = rows ? { ready: true, rows } : await fetchFeesRows(reportId);
    if (!got.ready) return null;
    const audit = await auditReport(got.rows, createdAt ?? new Date().toISOString(), origin);
    return buildFeeCheck(audit.findings, reportId, createdAt);
  } catch {
    return null;
  }
}

/**
 * Check the newest fee report for re-measured SKUs and email any changes.
 * `force` ("Check now") re-checks a report already checked and only emails when
 * something changed; the scheduled daily run always emails. Every run is saved
 * with both reports' numbers, and the email links to it.
 */
export async function runMeasurementCheck(opts: { force?: boolean; origin: string }): Promise<MeasurementCheckResult> {
  const s = load();
  const ranAt = new Date().toISOString();
  const runId = runIdFor(ranAt);
  const runUrl = `${opts.origin}/measurement-checks/${runId}`;

  let fc: FeeCheck | null = null;
  let tasks: TaskEvent[] | null = null;
  const finish = (r: Omit<MeasurementCheckResult, "ranAt">, cmp: ReportComparison | null): MeasurementCheckResult => {
    const result: MeasurementCheckResult = { ranAt, runId, ...r };
    s.lastResult = result;
    save(s);
    saveRun({
      id: runId,
      ranAt,
      scheduled: !opts.force,
      outcome: r.outcome,
      message: r.message,
      emailed: r.emailed,
      changes: r.changes,
      comparison: cmp,
      feeCheck: fc,
      tasks,
    });
    return result;
  };

  // What every email carries so it can be checked: which two reports, every
  // product side by side, a link to the saved run, and the same as a CSV.
  // The fee check (Amazon's fee vs the box) comes first, then the reports.
  const appendix = (cmp: ReportComparison | null) => (fc ? feeCheckHtml(fc) : "") + clickUpTasksHtml(tasks) + verificationAppendix(cmp, runUrl, opts.origin);
  const attach = (cmp: ReportComparison | null): MailAttachment[] => [
    ...(fc
      ? [{ filename: `fba-fee-vs-box-${fc.reportId}.csv`, content: feeCheckCsv(fc), contentType: "text/csv" }]
      : []),
    ...(cmp
      ? [
          {
            filename: `fee-reports-${cmp.previous.reportId}-vs-${cmp.current.reportId}.csv`,
            content: comparisonCsv(cmp),
            contentType: "text/csv",
          },
        ]
      : []),
  ];

  if (!s.enabled && !opts.force) {
    return { ranAt, outcome: "disabled", message: "Measurement alerts are switched off." };
  }

  // The scheduled (daily) run always emails, so silence never means "didn't
  // run": no re-measures, no newer report, or why it failed. A manual "Check
  // now" (force) only emails when something changed.
  const daily = async (
    r: Omit<MeasurementCheckResult, "ranAt">,
    status: DailyStatus,
    cmp: ReportComparison | null,
  ): Promise<MeasurementCheckResult> => {
    if (opts.force || !s.enabled || !s.email) return finish(r, cmp);
    try {
      const sent = await sendMail(
        s.email,
        statusSubject(dailyStatusSubject(status), { failed: status.kind === "failed" }, fc),
        dailyStatusEmailHtml(status, opts.origin, appendix(cmp)),
        attach(cmp),
      );
      return finish({ ...r, emailed: sent.sent, emailError: sent.sent ? undefined : sent.reason }, cmp);
    } catch (e) {
      return finish({ ...r, emailed: false, emailError: e instanceof Error ? e.message : "send failed" }, cmp);
    }
  };
  const watched = () => Object.keys(s.baseline);

  try {
    const latest = await findLatestDoneReport();
    if (!latest) {
      const message = "Amazon has no finished fee report yet.";
      return daily({ outcome: "no_report", message }, { kind: "failed", checked: watched().length, reason: message }, null);
    }
    if (latest.reportId === s.lastReportId && !opts.force) {
      // No newer report: show the last comparison that was made, and check
      // the fees on the latest report again (the Library may have changed).
      fc = await feeCheckFor(latest.reportId, latest.createdTime, opts.origin);
      tasks = await syncClickUpTasks(fc, []);
      const cmp = s.previousReportId
        ? await loadComparison(s.previousReportId, { reportId: latest.reportId, createdAt: latest.createdTime }, watched())
        : null;
      return daily(
        {
          outcome: "no_new_report",
          message: `No fee report newer than ${latest.reportId} — nothing new to compare.`,
          reportId: latest.reportId,
          reportCreatedAt: latest.createdTime,
        },
        { kind: "no_new_report", checked: watched().length, reportCreatedAt: latest.createdTime },
        cmp,
      );
    }

    const amazon = await fetchFeesRows(latest.reportId);
    if (!amazon.ready) {
      const message = `Fee report ${latest.reportId} isn't readable yet (${amazon.status}).`;
      return daily({ outcome: "no_report", message }, { kind: "failed", checked: watched().length, reason: message }, null);
    }
    const createdAt = latest.createdTime ?? ranAt;
    storeFeeReport(latest.reportId, amazon.rows, createdAt);

    const audit = await auditReport(amazon.rows, createdAt, opts.origin);
    fc = buildFeeCheck(audit.findings, latest.reportId, createdAt);
    await recordSnapshots(audit.findings, latest.reportId);

    const firstRun = Object.keys(s.baseline).length === 0;
    const { changes, baseline } = detectMeasurementChanges(s.baseline, audit.findings, latest.reportId, createdAt);
    const bySku = new Map(amazon.rows.map((r) => [r.sku.trim().toLowerCase(), r]));
    for (const c of changes) {
      const r = bySku.get(c.sku.trim().toLowerCase());
      if (r) c.listing = { asin: r.asin, fnsku: r.fnsku, productName: r.productName };
    }

    // Tasks first, so the email can link to them. "Check now" raises them too:
    // a re-measure is only detected once, whichever run sees it.
    tasks = await syncClickUpTasks(fc, changes);

    // The report this one is compared with: the one checked last time, or -
    // re-checking the same report - the one before it.
    const previousId = s.lastReportId && s.lastReportId !== latest.reportId ? s.lastReportId : s.previousReportId;
    if (s.lastReportId && s.lastReportId !== latest.reportId) s.previousReportId = s.lastReportId;
    s.baseline = baseline;
    s.lastReportId = latest.reportId;
    const cmp = previousId
      ? await loadComparison(previousId, { reportId: latest.reportId, createdAt, rows: amazon.rows }, Object.keys(baseline))
      : null;

    const base = { reportId: latest.reportId, reportCreatedAt: createdAt };
    if (firstRun) {
      return finish(
        {
          ...base,
          outcome: "baseline_set",
          message: `Recorded Amazon's measurement for ${Object.keys(baseline).length} SKUs. Changes from the next report on will be emailed.`,
        },
        cmp,
      );
    }
    if (changes.length === 0) {
      return daily(
        { ...base, outcome: "no_changes", message: "Amazon's measurements are unchanged since the last report." },
        { kind: "no_changes", checked: watched().length, reportCreatedAt: createdAt },
        cmp,
      );
    }

    let emailed = false;
    let emailError: string | undefined;
    if (s.enabled && s.email) {
      const sent = await sendMail(s.email, statusSubject(changeSubject(changes), { remeasured: changes.length, nowOverBox: changes.filter((c) => c.verdict === "now_overcharged").length }, fc), changeEmailHtml(changes, opts.origin, appendix(cmp)), attach(cmp));
      emailed = sent.sent;
      emailError = sent.sent ? undefined : sent.reason;
    } else {
      emailError = s.email ? "alerts switched off" : "no email address set";
    }
    return finish(
      {
        ...base,
        outcome: "alerted",
        message: `${changes.length} SKU${changes.length === 1 ? "" : "s"} re-measured by Amazon.`,
        changes,
        emailed,
        emailError,
      },
      cmp,
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "Check failed.";
    return daily({ outcome: "error", message }, { kind: "failed", checked: watched().length, reason: message }, null);
  }
}

/** What every email carries so it can be checked: both reports side by side and a link to the saved run. */
export function verificationAppendix(cmp: ReportComparison | null, runUrl: string, origin: string): string {
  return (
    (cmp
      ? comparisonHtml(cmp)
      : `<p style="font-size:12px;color:#92400e">The previous report couldn't be loaded, so there is no side-by-side table this time.</p>`) +
    `<p style="margin:14px 0 0"><a href="${runUrl}" style="display:inline-block;background:#2f6fd6;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none;font-weight:600">View this check in the fee auditor</a></p>
<p style="font-size:11px;color:#a1a1aa;margin:4px 0 0">Opens on the PC running the fee auditor. All checks: ${origin}/measurement-checks</p>`
  );
}
