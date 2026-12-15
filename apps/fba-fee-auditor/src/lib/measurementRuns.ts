// Every measurement check is kept on disk, one file per run, so an email can
// link to a page that shows exactly what was compared - and so past checks
// can be looked up later. .data/measurement-checks/<id>.json
//
// The comparison names both Amazon reports and holds every product's numbers
// from each, so a check can be verified long after the reports have expired.

import { dataFile } from "./dataDir";
import fs from "node:fs";
import path from "node:path";
import type { ReportComparison } from "@/lib/reportComparison";
import type { FeeCheck } from "./feeCheck";
import type { TaskEvent } from "./clickupTasks";
import type { MeasurementChange } from "@/lib/measurementChanges";

const DIR = dataFile("measurement-checks");

export interface StoredRun {
  id: string;
  ranAt: string;
  /** The daily scheduled run, rather than "Check now". */
  scheduled: boolean;
  outcome: string;
  message: string;
  emailed?: boolean;
  changes?: MeasurementChange[];
  comparison: ReportComparison | null;
  /** Amazon's fee vs the Library box for every SKU (older runs have none). */
  feeCheck?: FeeCheck | null;
  /** What this check did in ClickUp; null when ClickUp isn't set up. */
  tasks?: TaskEvent[] | null;
}

export interface RunSummary {
  id: string;
  ranAt: string;
  scheduled: boolean;
  outcome: string;
  message: string;
  emailed?: boolean;
  changed: number;
  products: number;
  previousReportId: string | null;
  currentReportId: string | null;
}

/** A run id from its start time: sortable, readable, safe in a URL. */
export const runIdFor = (ranAt: string) => ranAt.slice(0, 19).replace(/:/g, "-") + "Z";

const valid = (id: string) => /^[0-9TZ-]+$/.test(id);

export function saveRun(run: StoredRun) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, `${run.id}.json`), JSON.stringify(run));
}

export function getRun(id: string): StoredRun | null {
  if (!valid(id)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), "utf8")) as StoredRun;
  } catch {
    return null;
  }
}

/** Newest first. */
export function listRuns(limit = 200): RunSummary[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  return files
    .sort()
    .reverse()
    .slice(0, limit)
    .map((f) => getRun(f.replace(/\.json$/, "")))
    .filter((r): r is StoredRun => !!r)
    .map((r) => ({
      id: r.id,
      ranAt: r.ranAt,
      scheduled: r.scheduled,
      outcome: r.outcome,
      message: r.message,
      emailed: r.emailed,
      changed: r.changes?.length ?? 0,
      products: r.comparison?.rows.length ?? 0,
      previousReportId: r.comparison?.previous.reportId ?? null,
      currentReportId: r.comparison?.current.reportId ?? null,
    }));
}
