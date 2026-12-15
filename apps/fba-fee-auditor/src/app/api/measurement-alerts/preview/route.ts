import { publicOrigin } from "@/lib/publicOrigin";
import { getMeasurementAlertState, verificationAppendix } from "@/lib/measurementAlerts";
import { getRun } from "@/lib/measurementRuns";
import { clickUpTasksHtml } from "@/lib/clickupTasks";
import { feeCheckHtml, statusSubject } from "@/lib/feeCheck";
import {
  changeEmailHtml,
  changeSubject,
  dailyStatusEmailHtml,
  dailyStatusSubject,
  type DailyStatus,
} from "@/lib/measurementChanges";

export const dynamic = "force-dynamic";

/** The last check's email, rendered as it is sent (change alert or daily status). */
export async function GET(req: Request) {
  const origin = publicOrigin(req);
  const s = getMeasurementAlertState();
  const r = s.lastResult;
  const run = r?.runId ? getRun(r.runId) : null;
  let subject = "";
  let html = `<p style="font-family:system-ui;color:#555">No check has run yet.</p>`;
  if (r) {
    const appendix = (run?.feeCheck ? feeCheckHtml(run.feeCheck) : "") + clickUpTasksHtml(run?.tasks) + verificationAppendix(run?.comparison ?? null, `${origin}/measurement-checks/${r.runId ?? ""}`, origin);
    if (r.changes && r.changes.length > 0) {
      subject = statusSubject(changeSubject(r.changes), { remeasured: r.changes.length, nowOverBox: r.changes.filter((c) => c.verdict === "now_overcharged").length }, run?.feeCheck ?? null);
      html = changeEmailHtml(r.changes, origin, appendix);
    } else {
      const status: DailyStatus = {
        kind: r.outcome === "no_changes" ? "no_changes" : r.outcome === "no_new_report" ? "no_new_report" : "failed",
        checked: s.trackedSkus,
        reportCreatedAt: r.reportCreatedAt,
        reason: r.message,
      };
      subject = statusSubject(dailyStatusSubject(status), { failed: status.kind === "failed" }, run?.feeCheck ?? null);
      html = dailyStatusEmailHtml(status, origin, appendix);
    }
  }
  const csv = run?.comparison
    ? `<div><b>Attachment:</b> <a href="/api/measurement-alerts/runs/${run.id}/csv">fee-reports-${run.comparison.previous.reportId}-vs-${run.comparison.current.reportId}.csv</a></div>`
    : "";
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Alert email preview</title><body style="max-width:760px;margin:20px auto;padding:0 16px"><div style="font-family:system-ui,sans-serif;font-size:13px;color:#555;border-bottom:1px solid #ddd;padding:10px 0;margin-bottom:14px"><div><b>To:</b> ${
      s.email || "(no address set)"
    }</div><div><b>Subject:</b> ${subject}</div>${csv}</div>${html}</body>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}
