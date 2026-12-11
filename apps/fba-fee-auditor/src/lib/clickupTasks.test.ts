import { describe, expect, it } from "vitest";
import type { AuditFinding } from "@platform/calc";
import { applyIssues, clickUpTasksHtml, dueDateFrom, type ClickUpClient, type TaskStore } from "./clickupTasks";
import { buildFeeCheck } from "./feeCheck";
import { buildIssues, markerOf, taskDescription, taskName } from "./feeIssues";
import type { MeasurementChange, Verdict } from "./measurementChanges";

const box = { longest: 4.8, median: 2.83, shortest: 2.48 };
const amz = { longest: 4.92, median: 3.07, shortest: 2.64 };

const finding = (status: AuditFinding["status"], over: Partial<AuditFinding> = {}): AuditFinding => ({
  sku: "SPBATH0029",
  asin: "B0CT968NJN",
  productName: "Bath toy",
  status,
  confidence: "high",
  tierInflated: false,
  amazonFee: 3.51,
  correctFee: 3.26,
  feeDeltaPerUnit: 0.25,
  amazonSides: amz,
  realSides: box,
  amazonWeightLb: 0.24,
  realWeightLb: 0.25,
  amazonTier: "UsLargeStandardSize",
  correctTier: "Large standard",
  dimsDiffer: true,
  weightDiffer: false,
  unitsSold: 848,
  recoverablePerUnit: 0,
  recoverableTotal: 0,
  notes: ["Why."],
  ...over,
});
const check = (...f: AuditFinding[]) => buildFeeCheck(f, "R1", "2026-12-10T01:04:32Z");
const ok = { amazonFee: 3.26, feeDeltaPerUnit: 0, amazonSides: box };

const change = (verdict: Verdict): MeasurementChange => ({
  sku: "SPBATH0029",
  before: { sides: box, weightLb: 0.24, tier: "UsLargeStandardSize", fee: 3.26, reportId: "R0", seenAt: "" },
  now: { sides: amz, weightLb: 0.24, tier: "UsLargeStandardSize", fee: 3.51, reportId: "R1", seenAt: "" },
  sidesChanged: true,
  weightChanged: false,
  tierChanged: false,
  realSides: box,
  realWeightLb: 0.25,
  correctTier: null,
  correctFee: null,
  overPerUnit: 0,
  unitsPerYear: null,
  overPerYear: null,
  verdict,
});

function fake() {
  const log: string[] = [];
  const state = { open: true, down: false, existing: null as { id: string; url: string; name: string } | null };
  const guard = () => {
    if (state.down) throw new Error("ClickUp 500");
  };
  const client: ClickUpClient = {
    findOpen: async () => (guard(), state.existing),
    create: async (t) => {
      guard();
      log.push(`create ${t.name}`);
      return { id: `t${log.length}`, url: `https://app.clickup.com/t/t${log.length}` };
    },
    isOpen: async () => (guard(), state.open),
    comment: async (id, text) => {
      guard();
      log.push(`comment ${id} ${text.split("\n")[0]}`);
    },
  };
  return { client, log, state };
}
const empty = (): TaskStore => ({ tasks: {}, pending: [] });
const noop = () => {};

describe("what becomes a task", () => {
  it("a fee above the box does; below, matching or with no box doesn't", () => {
    expect(buildIssues(check(finding("overcharge")), [])).toHaveLength(1);
    expect(buildIssues(check(finding("measurement_variance")), [])).toHaveLength(1);
    for (const s of ["undercharge", "ok", "missing_measurement"] as const) {
      expect(buildIssues(check(finding(s)), [])).toHaveLength(0);
    }
  });

  it("a re-measure does, unless it now matches the box or costs less", () => {
    expect(buildIssues(check(finding("ok", ok)), [change("now_larger")])[0].kind).toBe("remeasured");
    expect(buildIssues(check(finding("missing_measurement")), [change("no_box")])[0].kind).toBe("remeasured_no_box");
    expect(buildIssues(check(finding("ok", ok)), [change("now_matches")])).toHaveLength(0);
    expect(buildIssues(check(finding("undercharge")), [change("now_smaller")])).toHaveLength(0);
  });

  it("a re-measure that raised the fee is one task, not two", () => {
    const issues = buildIssues(check(finding("overcharge")), [change("now_overcharged")]);
    expect(issues).toHaveLength(1);
    expect(taskName(issues[0])).toBe("Open Amazon reimbursement case: FBA fee $0.25 too high – SPBATH0029 (B0CT968NJN)");
    expect(taskDescription(issues[0], null)).toContain("Amazon before");
  });

  it("the task is the numbers and a link to the box, nothing more", () => {
    const [i] = buildIssues(check(finding("measurement_variance")), []);
    const d = taskDescription(i, "https://library.example/products/1?tab=specs");
    for (const s of ["4.92 × 3.07 × 2.64 in", "12.5 × 7.8 × 6.7 cm", "12.2 × 7.2 × 6.3 cm", "$3.51", "$3.26", "$212 a year"]) {
      expect(d).toContain(s);
    }
    expect(d).toContain("(https://library.example/products/1?tab=specs)");
    expect(d).toMatch(/^\*\*Action: Open a case with Amazon: .*reimburse the \$0\.25 per unit/);
    expect(d).not.toContain("Size tier"); // same on both sides
    expect(d.endsWith(markerOf(i.sku))).toBe(true);
    expect(taskDescription({ ...i, boxTier: "Small standard" }, null)).toContain("| Size tier | Large standard | Small standard |");
  });
});

describe("the action fits the problem", () => {
  it("asks for no reimbursement when the fee is right or can't be checked", () => {
    const [larger] = buildIssues(check(finding("ok", ok)), [change("now_larger")]);
    const [noBox] = buildIssues(check(finding("missing_measurement")), [change("no_box")]);
    expect(taskDescription(larger, null)).toContain("No reimbursement needed");
    expect(taskDescription(noBox, null)).toContain("add the box to the Product Library");
    expect(taskName(larger)).not.toContain("reimbursement");
  });
});

describe("one task per problem", () => {
  it("is due 2 working days on, skipping weekends", () => {
    const due = (day: string) => new Date(dueDateFrom(new Date(`${day}T06:50:00Z`))).toISOString().slice(0, 10);
    expect(due("2026-12-09")).toBe("2026-12-11"); // Wed → Fri
    expect(due("2026-12-10")).toBe("2026-12-14"); // Thu → Mon
    expect(due("2026-12-11")).toBe("2026-12-15"); // Fri → Tue
    expect(due("2026-12-12")).toBe("2026-12-15"); // Sat → Tue
    expect(due("2026-12-31")).toBe("2027-01-04"); // Thu → Mon, across the year
  });

  it("raises it once, not daily", async () => {
    const { client, log } = fake();
    const store = empty();
    expect((await applyIssues(client, store, check(finding("overcharge")), [], noop))[0].action).toBe("created");
    // New rates alone aren't a new issue.
    expect((await applyIssues(client, store, check(finding("overcharge", { amazonFee: 3.7 })), [], noop))[0].action).toBe("known");
    expect(log).toHaveLength(1);
  });

  it("new numbers: comment while open, new task once closed, nothing if unchanged and closed", async () => {
    const { client, log, state } = fake();
    const store = empty();
    await applyIssues(client, store, check(finding("overcharge")), [], noop);
    const bigger = check(finding("overcharge", { amazonSides: { ...amz, shortest: 3 } }));
    expect((await applyIssues(client, store, bigger, [], noop))[0].action).toBe("updated");
    state.open = false;
    expect((await applyIssues(client, store, bigger, [], noop))[0].action).toBe("known");
    expect((await applyIssues(client, store, check(finding("overcharge")), [], noop))[0].action).toBe("created");
    expect(log.map((l) => l.split(" ")[0])).toEqual(["create", "comment", "create"]);
  });

  it("says when the fee matches again, once, and a return is raised again", async () => {
    const { client, log, state } = fake();
    const store = empty();
    await applyIssues(client, store, check(finding("overcharge")), [], noop);
    expect((await applyIssues(client, store, check(finding("ok", ok)), [], noop))[0].action).toBe("resolved");
    expect(await applyIssues(client, store, check(finding("ok", ok)), [], noop)).toEqual([]);
    state.open = false;
    expect((await applyIssues(client, store, check(finding("overcharge")), [], noop))[0].action).toBe("created");
    expect(log).toHaveLength(3);
  });

  it("keeps a re-measure ClickUp couldn't take, and raises it next time", async () => {
    const { client, state } = fake();
    const store = empty();
    const fc = check(finding("ok", ok));
    state.down = true;
    expect((await applyIssues(client, store, fc, [change("now_larger")], noop))[0].action).toBe("failed");
    state.down = false;
    expect((await applyIssues(client, store, fc, [], noop))[0].action).toBe("created");
    expect(store.pending).toEqual([]);
  });

  it("drops a queued fee issue that fixed itself meanwhile", async () => {
    const { client, log, state } = fake();
    const store = empty();
    state.down = true;
    await applyIssues(client, store, check(finding("overcharge")), [], noop);
    state.down = false;
    expect(await applyIssues(client, store, check(finding("ok", ok)), [], noop)).toEqual([]);
    expect(log).toEqual([]);
  });

  it("adopts an open task if local records were lost", async () => {
    const { client, log, state } = fake();
    state.existing = { id: "old", url: "https://app.clickup.com/t/old", name: "Old" };
    const ev = await applyIssues(client, empty(), check(finding("overcharge")), [], noop);
    expect(ev[0]).toMatchObject({ action: "known", url: "https://app.clickup.com/t/old" });
    expect(log).toEqual([]);
  });

  it("links the task in the email, and shows nothing when there is none", async () => {
    const { client } = fake();
    const ev = await applyIssues(client, empty(), check(finding("overcharge")), [], noop);
    expect(clickUpTasksHtml(ev)).toContain('href="https://app.clickup.com/t/t1"');
    expect(clickUpTasksHtml([])).toBe("");
    expect(clickUpTasksHtml(null)).toBe("");
  });
});
