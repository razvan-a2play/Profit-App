import { describe, expect, it } from "vitest";
import { toAgedSku } from "./agedInventory";
import type { AgedRow } from "./amazonInventory";
import { simulateAged, startingCohorts } from "./agedSimulation";

const row = (p: Partial<AgedRow>): AgedRow => ({
  sku: "SKU", asin: null, productName: null, yourPrice: null,
  age0_90: 0, age91_180: 0, age181_270: 0, age271_330: 0, age331_365: 0, age365Plus: 0,
  totalUnits: 0, ltsfActiveUnits: 0, ltsfRiskUnits: 0, aisMonthly: 0, aisUnits: 0, aisTiers: [],
  itemVolumeCuFt: null, unitsShippedT30: 0, unitsShippedT90: 0, daysOfSupply: null, ...p,
});

// SEZ0101002 as Amazon reported it on 2026-12-09.
const sez = toAgedSku(
  row({
    age0_90: 153, age91_180: 2029, age181_270: 2101, totalUnits: 4283,
    aisMonthly: 102.75, aisUnits: 3414, itemVolumeCuFt: 0.060195,
    unitsShippedT30: 400, unitsShippedT90: 952,
    aisTiers: [{ tier: "181-210", units: 3414, cost: 102.75 }],
  }),
);

describe("simulateAged", () => {
  const sim = simulateAged(sez, "2026-12-15");

  it("starts from Amazon's charge", () => {
    expect(sim.months[0]).toMatchObject({ date: "2026-12-15", agedUnits: 3414 });
    // 3414 x 0.060195 x 0.50 = 102.75 - the model reproduces Amazon's figure.
    expect(sim.months[0].charge).toBeCloseTo(102.75, 1);
  });

  it("sells oldest first and ages the rest a step", () => {
    // 400 sold; 3014 left, now 211-240 at $1.00; the 91-180 remainder starts arriving.
    expect(sim.months[1].date).toBe("2027-01-15");
    expect(sim.months[1].agedUnits).toBeGreaterThan(3014);
    expect(sim.months[1].charge!).toBeGreaterThan(180);
  });

  it("finds when it is clear and what it costs until then", () => {
    expect(sim.clearBy).not.toBeNull();
    const last = sim.months[sim.months.length - 1];
    expect(last.agedUnits).toBe(0);
    expect(sim.totalCharge!).toBeGreaterThan(102.75);
  });

  it("says what daily sales clear it by each later charge date", () => {
    expect(sim.targets.map((t) => t.date)).toEqual(["2027-01-15", "2027-02-15", "2027-03-15"]);
    // Clearing by Jan 15 means selling the 3,414 plus the ~239 that cross 181 by then: ~122/day.
    expect(sim.targets[0].perDay).toBeGreaterThan(110);
    expect(sim.targets[0].perDay).toBeLessThan(125);
    // Later dates need less, and every target beats today's pace or it would already be clear.
    expect(sim.targets[2].perDay).toBeLessThan(sim.targets[0].perDay);
    const check = simulateAged(sez, "2026-12-15", sim.targets[1].perDay);
    expect(check.months.find((m) => m.date === "2027-02-15")?.agedUnits).toBe(0);
  });

  it("puts the 91-180 remainder and new stock behind the aged units", () => {
    const c = startingCohorts(sez);
    expect(c[0]).toEqual({ age: 181, units: 3414 });
    expect(Math.round(c.reduce((t, x) => t + x.units, 0))).toBe(3414 + (2029 - 1313) + 153);
  });

  it("a SKU with nothing aged is clear at once", () => {
    const s = simulateAged(toAgedSku(row({ age0_90: 500, totalUnits: 500, unitsShippedT30: 300, unitsShippedT90: 900 })), "2026-12-15");
    expect(s.clearBy).toBe("2026-12-15");
    expect(s.targets.every((t) => t.perDay === 0)).toBe(true);
  });
});
