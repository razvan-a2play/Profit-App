// Who the monthly reports (FBA aged, AWD ageing) go to: a saved list, else
// the Slack channel address from the re-measure alerts' recipients.

import { dataFile } from "./dataDir";
import fs from "node:fs";
import path from "node:path";
import { getMeasurementAlertState } from "@/lib/measurementAlerts";

const FILE = dataFile("aged-report.json");

export interface MonthlyReportStore {
  /** Comma-separated recipients. Default: the Slack channel the alerts go to. */
  email?: string;
  lastSent?: { at: string; to: string; subject: string; reportId: string | null; test: boolean };
  lastAwdSent?: { at: string; to: string; subject: string; test: boolean };
}

export function loadReportStore(): MonthlyReportStore {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8")) as MonthlyReportStore;
  } catch {
    return {};
  }
}

export function saveReportStore(s: MonthlyReportStore) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(s, null, 2));
}

export function reportRecipients(s: MonthlyReportStore = loadReportStore()): string {
  if (s.email?.trim()) return s.email;
  return (getMeasurementAlertState().email ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter((e) => /@[^@]*slack\.com$/i.test(e))
    .join(", ");
}
