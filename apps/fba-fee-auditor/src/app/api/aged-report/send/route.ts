import { publicOrigin } from "@/lib/publicOrigin";
import { NextResponse } from "next/server";
import { fetchAged } from "@/lib/amazonInventory";
import { rankAged, toAgedSku, totalAged } from "@/lib/agedInventory";
import { agedReportCsv, agedReportHtml, agedReportSubject, type AgedReportInput } from "@/lib/agedReport";
import { loadReportStore, reportRecipients, saveReportStore } from "@/lib/reportRecipients";
import { sendMail } from "@/lib/mailer";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Build and email the monthly FBA aged-inventory report. Scheduled on the 1st
 * by the gateway; `?test=1` sends it now with "[Test]" in the subject.
 * GET (or `?preview=1`) returns the HTML without sending.
 */
async function handle(req: Request) {
  const url = new URL(req.url);
  const test = url.searchParams.get("test") === "1";
  const preview = req.method === "GET" || url.searchParams.get("preview") === "1";
  const store = loadReportStore();
  const to = reportRecipients(store);

  const aged = await fetchAged();
  if (!aged.ready) {
    return NextResponse.json({ sent: false, error: `Amazon's report isn't ready (${aged.status ?? "pending"}).` }, { status: 503 });
  }
  const rows = rankAged(aged.rows.map(toAgedSku));
  const input: AgedReportInput = {
    reportId: aged.reportId ?? null,
    dataAsOf: aged.dataAsOf ?? null,
    rows,
    totals: totalAged(rows),
    origin: publicOrigin(req),
  };
  const subject = (test ? "[Test] " : "") + agedReportSubject(input);
  const html = agedReportHtml(input);
  if (preview) {
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>Aged report preview</title><body style="max-width:800px;margin:20px auto;padding:0 16px"><div style="font:13px system-ui;color:#555;border-bottom:1px solid #ddd;padding:8px 0;margin-bottom:14px"><b>To:</b> ${
        to || "(none)"
      }<br><b>Subject:</b> ${subject}</div>${html}</body>`,
      { headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
  if (!to) return NextResponse.json({ sent: false, error: "No recipient set." }, { status: 400 });

  const month = (input.dataAsOf ?? new Date().toISOString()).slice(0, 7);
  const res = await sendMail(to, subject, html, [
    { filename: `fba-aged-inventory-${month}.csv`, content: agedReportCsv(input), contentType: "text/csv" },
  ]);
  if (!res.sent) return NextResponse.json({ sent: false, error: res.reason ?? "send failed" }, { status: 502 });
  store.lastSent = { at: new Date().toISOString(), to, subject, reportId: input.reportId, test };
  saveReportStore(store);
  return NextResponse.json({ sent: true, to, subject, reportId: input.reportId });
}

/** POST sends; GET only previews, so opening the URL never sends anything. */
export const POST = handle;
export const GET = handle;
