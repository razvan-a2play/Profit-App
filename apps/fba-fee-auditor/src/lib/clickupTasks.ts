// Turns the daily check's issues into ClickUp tasks: one per SKU and problem,
// never one a day.
//
//  - new issue                         → a task, assigned and high priority
//  - same issue again                  → nothing
//  - numbers changed, task still open  → a comment
//  - numbers changed, task closed      → a new task
//  - fee matches the box again         → a comment saying it can be closed
//
// Closing a task therefore also means "seen, leave it": the same issue is not
// raised twice. On when CLICKUP_API_TOKEN, CLICKUP_LIST_ID and
// CLICKUP_ASSIGNEE_ID are set. State lives in .data/clickup-tasks.json.

import { dataFile } from "./dataDir";
import fs from "node:fs";
import path from "node:path";
import { getProductLibraryConfig } from "./env";
import { fetchProductIndex } from "./productLibrary";
import type { FeeCheck } from "./feeCheck";
import type { MeasurementChange } from "./measurementChanges";
import {
  buildIssues,
  changedComment,
  markerOf,
  resolvedComment,
  sameIssue,
  snapshotOf,
  taskDescription,
  taskName,
  type FeeIssue,
  type IssueSnapshot,
} from "./feeIssues";

const FILE = dataFile("clickup-tasks.json");
const API = "https://api.clickup.com/api/v2";

/** Working days to open the case, from the day the task is created. */
export const DUE_WORKING_DAYS = 2;

/** Skips Saturdays and Sundays. Noon UTC, so it is the same calendar day in the US and Europe. */
export function dueDateFrom(now: Date): number {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
  for (let left = DUE_WORKING_DAYS; left > 0; ) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
  }
  return d.getTime();
}

export interface TaskRecord {
  sku: string;
  taskId: string;
  url: string;
  name: string;
  createdAt: string;
  issue: IssueSnapshot;
  /** The fee matched the box again; the next issue is a new one. */
  resolvedAt?: string;
}

export interface TaskStore {
  tasks: Record<string, TaskRecord>;
  /**
   * Issues ClickUp couldn't take yet. A re-measure is only detected once, so
   * without this a ClickUp outage that day would lose it for good.
   */
  pending: FeeIssue[];
}

export interface TaskEvent {
  sku: string;
  action: "created" | "updated" | "resolved" | "known" | "failed";
  url?: string;
  name?: string;
  error?: string;
}

/** The few ClickUp calls needed; swapped for a fake in tests. */
export interface ClickUpClient {
  /** An open task in the list whose description carries the marker. */
  findOpen(marker: string): Promise<{ id: string; url: string; name: string } | null>;
  create(t: { name: string; markdown: string }): Promise<{ id: string; url: string }>;
  /** False when closed, done or deleted. */
  isOpen(taskId: string): Promise<boolean>;
  comment(taskId: string, text: string): Promise<void>;
}

export function clickUpClient(): ClickUpClient | null {
  const token = process.env.CLICKUP_API_TOKEN?.trim();
  const list = process.env.CLICKUP_LIST_ID?.trim();
  const assignee = Number(process.env.CLICKUP_ASSIGNEE_ID);
  if (!token || !list || !assignee) return null;

  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(`${API}${url}`, {
      method,
      headers: { Authorization: token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (res.status === 404) return null;
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`ClickUp ${res.status}: ${String(json.err ?? res.statusText)}`);
    return json;
  };

  return {
    async findOpen(marker) {
      for (let page = 0; page < 10; page++) {
        const r = await call("GET", `/list/${list}/task?page=${page}&include_closed=false&subtasks=true`);
        const tasks = (r?.tasks ?? []) as { id: string; url: string; name: string; description?: string; text_content?: string }[];
        const hit = tasks.find((t) => `${t.description ?? ""}\n${t.text_content ?? ""}\n`.includes(`${marker}\n`));
        if (hit) return { id: hit.id, url: hit.url, name: hit.name };
        if (tasks.length < 100) return null;
      }
      return null;
    },
    async create(t) {
      const r = await call("POST", `/list/${list}/task`, {
        name: t.name,
        markdown_description: t.markdown,
        assignees: [assignee],
        priority: 2, // high
        due_date: dueDateFrom(new Date()),
        due_date_time: false,
      });
      if (!r?.id) throw new Error("ClickUp didn't return a task (is CLICKUP_LIST_ID right?)");
      return { id: String(r.id), url: String(r.url) };
    },
    async isOpen(taskId) {
      const r = await call("GET", `/task/${taskId}`);
      const type = (r?.status as { type?: string } | undefined)?.type;
      return !!r && type !== "closed" && type !== "done";
    },
    async comment(taskId, text) {
      const r = await call("POST", `/task/${taskId}/comment`, { comment_text: text, notify_all: false });
      if (!r) throw new Error("ClickUp task not found");
    },
  };
}

export function loadTaskStore(): TaskStore {
  let raw: string;
  try {
    raw = fs.readFileSync(FILE, "utf8");
  } catch {
    return { tasks: {}, pending: [] };
  }
  // A damaged file throws rather than reading as empty: empty would re-raise everything.
  const s = JSON.parse(raw) as Partial<TaskStore>;
  return { tasks: s.tasks ?? {}, pending: s.pending ?? [] };
}

export function saveTaskStore(s: TaskStore) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(s, null, 2));
}

const keyOf = (sku: string) => sku.trim().toLowerCase();
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "ClickUp request failed");

/** Apply one check's result to ClickUp. `save` runs after every change, so a crash can't repeat a task. */
export async function applyIssues(
  client: ClickUpClient,
  store: TaskStore,
  fc: FeeCheck | null,
  changes: MeasurementChange[],
  save: (s: TaskStore) => void,
  libraryUrlOf: (sku: string) => string | null = () => null,
): Promise<TaskEvent[]> {
  const events: TaskEvent[] = [];
  const now = () => new Date().toISOString();
  const fresh = buildIssues(fc, changes);
  const seen = new Set(fresh.map((i) => keyOf(i.sku)));
  // Anything left over from a failed day, unless today already says more about
  // that SKU - including that its fee is fine again.
  const fine = new Set((fc?.rows ?? []).filter((r) => r.status === "ok").map((r) => keyOf(r.sku)));
  const stillOpen = (p: FeeIssue) =>
    !seen.has(keyOf(p.sku)) && !((p.kind === "overcharge" || p.kind === "measurement_variance") && fine.has(keyOf(p.sku)));
  const issues = [...fresh, ...store.pending.filter(stillOpen)];
  store.pending = [];

  for (const issue of issues) {
    const key = keyOf(issue.sku);
    const rec = store.tasks[key];
    const snap = snapshotOf(issue);
    try {
      if (rec && !rec.resolvedAt && sameIssue(rec.issue, snap)) {
        events.push({ sku: issue.sku, action: "known", url: rec.url, name: rec.name });
        continue;
      }
      if (rec && (await client.isOpen(rec.taskId))) {
        await client.comment(rec.taskId, changedComment(issue));
        store.tasks[key] = { ...rec, issue: snap, resolvedAt: undefined };
        events.push({ sku: issue.sku, action: "updated", url: rec.url, name: rec.name });
      } else {
        const name = taskName(issue);
        const existing = rec ? null : await client.findOpen(markerOf(issue.sku));
        const task = existing ?? (await client.create({ name, markdown: taskDescription(issue, libraryUrlOf(issue.sku)) }));
        store.tasks[key] = {
          sku: issue.sku,
          taskId: task.id,
          url: task.url,
          name: existing?.name ?? name,
          createdAt: now(),
          issue: snap,
        };
        events.push({ sku: issue.sku, action: existing ? "known" : "created", url: task.url, name: store.tasks[key].name });
      }
    } catch (e) {
      store.pending.push(issue);
      events.push({ sku: issue.sku, action: "failed", error: messageOf(e) });
    }
    save(store);
  }

  // Fees that match the box again.
  for (const r of fc?.rows ?? []) {
    const rec = store.tasks[keyOf(r.sku)];
    const wasFee = rec && (rec.issue.kind === "overcharge" || rec.issue.kind === "measurement_variance");
    if (!rec || rec.resolvedAt || !wasFee || r.status !== "ok") continue;
    try {
      if (await client.isOpen(rec.taskId)) {
        await client.comment(rec.taskId, resolvedComment(r, fc!.reportCreatedAt));
        events.push({ sku: r.sku, action: "resolved", url: rec.url, name: rec.name });
      }
      rec.resolvedAt = now();
    } catch (e) {
      events.push({ sku: r.sku, action: "failed", error: messageOf(e) });
    }
    save(store);
  }
  save(store);
  return events;
}

/**
 * Link to a SKU's box in the Product Library. None for a localhost address:
 * it would only open on this PC, and the task is for someone else.
 */
async function libraryLinks(): Promise<(sku: string) => string | null> {
  const base = getProductLibraryConfig()?.appUrl;
  if (!base || /\/\/(localhost|127\.)/.test(base)) return () => null;
  const index = await fetchProductIndex().catch(() => ({}) as Record<string, string>);
  return (sku) => (index[keyOf(sku)] ? `${base}/products/${index[keyOf(sku)]}?tab=specs` : `${base}/products`);
}

/** Called by every check. Never throws: a ClickUp problem must not cost the email. Null when not set up. */
export async function syncClickUpTasks(fc: FeeCheck | null, changes: MeasurementChange[]): Promise<TaskEvent[] | null> {
  const client = clickUpClient();
  if (!client) return null;
  try {
    return await applyIssues(client, loadTaskStore(), fc, changes, saveTaskStore, await libraryLinks());
  } catch (e) {
    return [{ sku: "", action: "failed", error: messageOf(e) }];
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LABEL: Record<TaskEvent["action"], string> = {
  created: "New task",
  updated: "Numbers changed, comment added",
  resolved: "Fee matches again, can be closed",
  known: "Already raised",
  failed: "Couldn't update ClickUp, will retry at the next check",
};

/** The email and check-page section; empty when there is nothing to list. */
export function clickUpTasksHtml(events: TaskEvent[] | null | undefined): string {
  if (!events?.length) return "";
  return `<div style="margin:20px 0 0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b">
<h3 style="font-size:15px;margin:0 0 6px">ClickUp tasks</h3>
${events
  .map(
    (e) => `<p style="font-size:13px;margin:0 0 4px${e.action === "failed" ? ";color:#b91c1c" : ""}">${LABEL[e.action]}: ${
      e.url ? `<a href="${esc(e.url)}" style="color:#2f6fd6">${esc(e.name ?? e.sku)}</a>` : esc([e.sku, e.error].filter(Boolean).join(" — "))
    }</p>`,
  )
  .join("\n")}
</div>`;
}
