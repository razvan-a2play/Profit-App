import { describe, expect, it } from "vitest";
import type { AuditFinding } from "@platform/calc";
import { buildFeeCheck, feeCheckCsv, feeCheckHtml, feeCheckSubjectPart, statusSubject } from "./feeCheck";

const f = (sku: string, status: AuditFinding["status"], amazonFee: number | null, correctFee: number | undefined, unitsSold?: number): AuditFinding => ({
  sku,
  asin: "B0" + sku,
  status,
  confidence: "high",
  tierInflated: false,
  amazonFee,
  correctFee,
  feeDeltaPerUnit: amazonFee != null && correctFee != null ? amazonFee - correctFee : 0,
  dimsDiffer: false,
  weightDiffer: false,
  unitsSold,
  recoverablePerUnit: 0,
  recoverableTotal: 0,
  notes: [],
});

const fc = buildFeeCheck(
  [
    f("OK1", "ok", 6, 6, 1000),
    f("OVER", "overcharge", 7.71, 7.11, 1000),
    f("VAR", "measurement_variance", 5.5, 5.4, 200),
    f("NOBOX", "missing_measurement", 4, undefined),
    f("GONE", "missing_amazon", null, 5),
  ],
  "R1",
  "2026-12-10T06:30:00Z",
);

describe("daily fee check", () => {
  it("covers every SKU in Amazon's report, mismatches first", () => {
    expect(fc.rows.map((r) => r.sku)).toEqual(["OVER", "VAR", "NOBOX", "OK1"]);
    expect(fc.counts).toMatchObject({ ok: 1, overcharge: 1, measurement_variance: 1, missing_measurement: 1 });
  });

  it("prices the difference per unit and per year", () => {
    const over = fc.rows[0];
    expect(over.deltaPerUnit).toBe(0.6);
    expect(over.perYear).toBe(600);
    expect(fc.overPerYear).toBe(620); // 600 + 0.10 x 200
  });

  it("flags it in the subject only when Amazon charges above the box", () => {
    expect(feeCheckSubjectPart(fc)).toBe(" · 2 fees above your box");
    const clean = buildFeeCheck([f("A", "ok", 6, 6)], "R2", null);
    expect(feeCheckSubjectPart(clean)).toBe("");
    expect(feeCheckHtml(clean)).toContain("No SKU is charged above your box");
  });

  it("lists the mismatches in the email and everything in the CSV", () => {
    const html = feeCheckHtml(fc);
    expect(html).toContain("2 SKUs charged above your box");
    expect(html).toContain("OVER");
    expect(html).not.toContain(">OK1<");
    expect(html).toContain("No box in the Library, so no fee to compare (1)");
    expect(feeCheckCsv(fc).trim().split("\r\n")).toHaveLength(5);
  });
});

describe("subject status mark", () => {
  const clean = buildFeeCheck([f("A", "ok", 6, 6)], "R2", null);
  const varOnly = buildFeeCheck([f("V", "measurement_variance", 5.5, 5.4)], "R3", null);
  it("✅ when nothing changed and every fee matches", () => {
    expect(statusSubject("No re-measures today", {}, clean)).toBe("✅ No re-measures today");
  });
  it("⚠️ for a fee above the box or a re-measure", () => {
    expect(statusSubject("No re-measures today", {}, varOnly)).toBe("⚠️ No re-measures today · 1 fee above your box");
    expect(statusSubject("Amazon re-measured X", { remeasured: 1 }, clean)).toMatch(/^⚠️/);
  });
  it("🔴 for an overcharge, a re-measure billed above the box, or a failed check", () => {
    expect(statusSubject("x", {}, fc)).toMatch(/^🔴/);
    expect(statusSubject("x", { remeasured: 1, nowOverBox: 1 }, clean)).toMatch(/^🔴/);
    expect(statusSubject("Measurement check couldn't run today", { failed: true }, null)).toMatch(/^🔴/);
  });
});
