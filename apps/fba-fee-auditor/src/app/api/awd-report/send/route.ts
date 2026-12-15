import { publicOrigin } from "@/lib/publicOrigin";
import { NextResponse } from "next/server";
import { loadAwdAgeing } from "@/lib/awdAgeingData";
import { awdReportCsv, awdReportHtml, awdReportSubject, type AwdReportInput } from "@/lib/awdReport";
import { loadReportStore, reportRecipients, saveReportStore } from "@/lib/reportRecipients";
import { sendMail } from "@/lib/mailer";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Build and email the monthly AWD ageing report, to the same place as the FBA
 * aged report. POST sends (`?test=1` adds "[Test]"); GET only previews.
 */
async function handle(req: Request) {
  const url = new URL(req.url);
  const test = url.searchParams.get("test") === "1";
  const preview = req.method === "GET";
  const store = loadReportStore();
  const to = reportRecipients(store);

  let data;
  try {
    data = await loadAwdAgeing();
  } catch (err) {
    return NextResponse.json({ sent: false, error: err instanceof Error ? err.message : "AWD data failed" }, { status: 502 });
  }
  const input: AwdReportInput = {
    asOf: data.asOf,
    skus: data.skus,
    historyFrom: data.historyFrom,
    receiptsComplete: data.receiptsComplete,
    origin: publicOrigin(req),
  };
  const subject = (test ? "[Test] " : "") + awdReportSubject(input);
  const html = awdReportHtml(input);
  if (preview) {
    return new Response(
      `<!doctype html><meta charset="utf-8"><title>AWD report preview</title><body style="max-width:800px;margin:20px auto;padding:0 16px"><div style="font:13px system-ui;color:#555;border-bottom:1px solid #ddd;padding:8px 0;margin-bottom:14px"><b>To:</b> ${
        to || "(none)"
      }<br><b>Subject:</b> ${subject}</div>${html}</body>`,
      { headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
  if (!to) return NextResponse.json({ sent: false, error: "No recipient set." }, { status: 400 });
  const res = await sendMail(to, subject, html, [
    { filename: `awd-ageing-${data.asOf.slice(0, 7)}.csv`, content: awdReportCsv(input), contentType: "text/csv" },
  ]);
  if (!res.sent) return NextResponse.json({ sent: false, error: res.reason ?? "send failed" }, { status: 502 });
  store.lastAwdSent = { at: new Date().toISOString(), to, subject, test };
  saveReportStore(store);
  return NextResponse.json({ sent: true, to, subject });
}

export const POST = handle;
export const GET = handle;
