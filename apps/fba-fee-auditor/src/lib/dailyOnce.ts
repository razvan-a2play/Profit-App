// The automatic daily report goes out once a day, however many schedulers ask
// for it (the gateway, the Windows task, a retry). Asking by hand still sends.

import { listRuns } from "./measurementRuns";

/** The team's day: a server's own clock is UTC. */
export const REPORT_TIMEZONE = "Europe/Bucharest";

export const reportDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: REPORT_TIMEZONE });

/** Today's report that was already sent, if any. */
export function sentToday(now = new Date(), runs = listRuns(30)) {
  const today = reportDay(now);
  return runs.find((r) => r.scheduled && r.emailed === true && reportDay(new Date(r.ranAt)) === today) ?? null;
}

let inFlight: Promise<unknown> | null = null;

/** Run `send` unless today's went out; two callers at once share one run. */
export async function oncePerDay<T>(send: () => Promise<T>, alreadySent: () => { id: string } | null = sentToday) {
  while (inFlight) await inFlight.catch(() => {});
  const sent = alreadySent();
  if (sent) return { outcome: "already_sent" as const, message: "Today's report was already sent.", emailed: true, runId: sent.id };
  const run = send();
  inFlight = run;
  try {
    return await run;
  } finally {
    inFlight = null;
  }
}
