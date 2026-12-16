import { describe, expect, it, vi } from "vitest";
import { oncePerDay, reportDay, sentToday } from "./dailyOnce";
import type { RunSummary } from "./measurementRuns";

const run = (ranAt: string, o: Partial<RunSummary> = {}): RunSummary => ({
  id: ranAt, ranAt, scheduled: true, outcome: "no_changes", message: "", emailed: true, changed: 0, products: 1, previousReportId: null, currentReportId: null, ...o,
});

describe("one automatic report a day", () => {
  it("counts the day in Romania, not UTC", () => {
    expect(reportDay(new Date("2026-12-16T22:30:00Z"))).toBe("2026-12-17");
  });

  it("only a scheduled report that was really sent counts", () => {
    const now = new Date("2026-12-17T06:00:00Z");
    expect(sentToday(now, [run("2026-12-17T05:50:00Z")])).not.toBeNull();
    expect(sentToday(now, [run("2026-12-16T06:00:00Z")])).toBeNull();
    expect(sentToday(now, [run("2026-12-17T05:50:00Z", { emailed: false })])).toBeNull();
    expect(sentToday(now, [run("2026-12-17T05:50:00Z", { scheduled: false })])).toBeNull();
  });

  it("two schedulers at the same moment send once; a failure lets the next try", async () => {
    let sent: { id: string } | null = null;
    const send = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10));
      sent = { id: "1" };
      return { outcome: "no_changes" as const };
    });
    const [a, b] = await Promise.all([oncePerDay(send, () => sent), oncePerDay(send, () => sent)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect([a.outcome, b.outcome]).toEqual(["no_changes", "already_sent"]);

    sent = null;
    await expect(oncePerDay(async () => { throw new Error("x"); }, () => sent)).rejects.toThrow("x");
    await oncePerDay(send, () => sent);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
