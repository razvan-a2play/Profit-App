import { describe, expect, it } from "vitest";
import type { AuditFinding } from "@platform/calc";
import { detectMeasurementChanges, changeEmailHtml, changeSubject } from "./measurementChanges";

const finding = (o: Partial<AuditFinding>): AuditFinding =>
  ({
    sku: "BOX",
    status: "ok",
    amazonTier: "Large standard",
    correctTier: "Large standard",
    amazonFee: 4.5,
    correctFee: 4.5,
    feeDeltaPerUnit: 0,
    amazonSides: { longest: 10, median: 8, shortest: 3 },
    realSides: { longest: 10, median: 8, shortest: 3 },
    amazonWeightLb: 1.2,
    realWeightLb: 1.2,
    recoverableTotal: 0,
    notes: [],
    ...o,
  }) as AuditFinding;

const first = detectMeasurementChanges({}, [finding({})], "r1", "2026-12-01T00:00:00Z");

describe("detectMeasurementChanges", () => {
  it("adds a SKU seen for the first time to the baseline without alerting", () => {
    expect(first.changes).toHaveLength(0);
    expect(first.added).toEqual(["BOX"]);
    expect(first.baseline.box.weightLb).toBe(1.2);
  });

  it("ignores rounding-sized wobble and a fee change on its own", () => {
    const r = detectMeasurementChanges(
      first.baseline,
      [finding({ amazonSides: { longest: 10.04, median: 8, shortest: 3 }, amazonWeightLb: 1.205, amazonFee: 4.9 })],
      "r2",
      "2026-12-02T00:00:00Z",
    );
    expect(r.changes).toHaveLength(0);
    expect(r.baseline.box.fee).toBe(4.9);
  });

  it("reports a re-measure that now bills above the box, in money", () => {
    const r = detectMeasurementChanges(
      first.baseline,
      [
        finding({
          status: "overcharge",
          amazonSides: { longest: 12, median: 8, shortest: 3 },
          amazonTier: "Large standard 2",
          amazonFee: 5.1,
          feeDeltaPerUnit: 0.6,
          unitsSold: 1000,
        }),
      ],
      "r2",
      "2026-12-02T00:00:00Z",
    );
    const c = r.changes[0];
    expect(c.sidesChanged && c.tierChanged).toBe(true);
    expect(c.weightChanged).toBe(false);
    expect(c.verdict).toBe("now_overcharged");
    expect(c.overPerYear).toBe(600);
    expect(c.before.reportId).toBe("r1");
    expect(changeSubject(r.changes)).toContain("BOX: 1 now billed above your box");
    expect(changeEmailHtml(r.changes, "http://x")).toContain("$600");
    expect(changeEmailHtml(r.changes, "http://x")).toContain("▲ +$0.60/unit · +$600/year");
  });

  it("says when a re-measure brings Amazon back in line with the box", () => {
    const off = detectMeasurementChanges({}, [finding({ amazonWeightLb: 1.6 })], "r1", "a").baseline;
    const r = detectMeasurementChanges(off, [finding({})], "r2", "b");
    expect(r.changes[0].verdict).toBe("now_matches");
  });

  it("flags bigger-than-the-box even when the fee hasn't moved, and smaller as smaller", () => {
    const bigger = detectMeasurementChanges(first.baseline, [finding({ amazonWeightLb: 1.4 })], "r2", "b");
    expect(bigger.changes[0].verdict).toBe("now_larger");
    const smaller = detectMeasurementChanges(first.baseline, [finding({ amazonWeightLb: 1.0 })], "r2", "b");
    expect(smaller.changes[0].verdict).toBe("now_smaller");
  });

  it("calls a gap the audit rates as variance not disputable", () => {
    const r = detectMeasurementChanges(
      first.baseline,
      [finding({ status: "measurement_variance", amazonWeightLb: 1.19, amazonTier: "Large standard 2", feeDeltaPerUnit: 0.25 })],
      "r2",
      "b",
    );
    expect(r.changes[0].verdict).toBe("now_variance");
  });

  it("still reports a change for a SKU with no box in the Library", () => {
    const r = detectMeasurementChanges(
      first.baseline,
      [finding({ realSides: undefined, realWeightLb: undefined, amazonWeightLb: 2 })],
      "r2",
      "b",
    );
    expect(r.changes[0].verdict).toBe("no_box");
  });
});

describe("verdict when Amazon charges less", () => {
  it("says you pay less even if one side is longer than the box", () => {
    const base = detectMeasurementChanges({}, [
      {
        sku: "X", status: "ok", amazonTier: "L", correctTier: "L", amazonFee: 7.71, correctFee: 8.21, feeDeltaPerUnit: -0.5,
        amazonSides: { longest: 9.25, median: 8.03, shortest: 2.48 }, realSides: { longest: 9.13, median: 8.19, shortest: 2.44 },
        amazonWeightLb: 3.46, realWeightLb: 4.76, recoverableTotal: 0, notes: [],
      } as never,
    ], "a", "a").baseline;
    const r = detectMeasurementChanges(base, [
      {
        sku: "X", status: "ok", amazonTier: "L", correctTier: "L", amazonFee: 7.71, correctFee: 8.21, feeDeltaPerUnit: -0.5,
        amazonSides: { longest: 9.29, median: 7.87, shortest: 2.52 }, realSides: { longest: 9.13, median: 8.19, shortest: 2.44 },
        amazonWeightLb: 3.44, realWeightLb: 4.76, recoverableTotal: 0, notes: [],
      } as never,
    ], "b", "b");
    expect(r.changes[0].verdict).toBe("now_smaller");
  });
});

describe("daily status email", () => {
  it("says no re-measures and how many products were checked", async () => {
    const { dailyStatusSubject, dailyStatusEmailHtml } = await import("./measurementChanges");
    const s = { kind: "no_changes" as const, checked: 30, reportCreatedAt: "2026-12-09T06:36:37+00:00" };
    expect(dailyStatusSubject(s)).toBe("No re-measures today · 30 products checked");
    expect(dailyStatusEmailHtml(s, "http://x")).toContain("all <strong>30 products</strong>");
  });

  it("says when the check couldn't run, and why", async () => {
    const { dailyStatusSubject, dailyStatusEmailHtml } = await import("./measurementChanges");
    const s = { kind: "failed" as const, checked: 30, reason: "gateway down" };
    expect(dailyStatusSubject(s)).toBe("Measurement check couldn't run today");
    expect(dailyStatusEmailHtml(s, "http://x")).toContain("gateway down");
  });
});
