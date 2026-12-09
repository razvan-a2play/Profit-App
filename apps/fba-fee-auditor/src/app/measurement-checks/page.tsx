import Link from "next/link";
import { Ruler } from "lucide-react";
import { listRuns } from "@/lib/measurementRuns";

export const dynamic = "force-dynamic";

const OUTCOME: Record<string, { label: string; cls: string }> = {
  alerted: { label: "Re-measured", cls: "bg-red-100 text-red-800" },
  no_changes: { label: "No re-measures", cls: "bg-green-100 text-green-800" },
  no_new_report: { label: "No new report", cls: "bg-green-100 text-green-800" },
  baseline_set: { label: "Started", cls: "bg-zinc-100 text-zinc-700" },
  no_report: { label: "Couldn't run", cls: "bg-amber-100 text-amber-800" },
  error: { label: "Couldn't run", cls: "bg-amber-100 text-amber-800" },
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/** Every measurement check that has run, newest first. */
export default function MeasurementChecksPage() {
  const runs = listRuns();
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <header className="mb-6 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Ruler className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Re-measure checks</h1>
          <p className="text-sm text-muted-foreground">
            Every check of Amazon&apos;s fee reports, with both reports side by side.{" "}
            <Link href="/settings/notifications" className="text-primary hover:underline">
              Alert settings
            </Link>
          </p>
        </div>
      </header>
      {runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No checks saved yet. The next one will appear here.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="py-2 pr-3">When</th>
              <th className="py-2 pr-3">Result</th>
              <th className="py-2 pr-3">Reports compared</th>
              <th className="py-2 pr-3 text-right">Products</th>
              <th className="py-2 pr-3">Run</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const o = OUTCOME[r.outcome] ?? { label: r.outcome, cls: "bg-zinc-100 text-zinc-700" };
              return (
                <tr key={r.id} className="border-b">
                  <td className="py-2 pr-3 whitespace-nowrap">{when(r.ranAt)}</td>
                  <td className="py-2 pr-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${o.cls}`}>
                      {o.label}
                      {r.changed > 0 ? ` · ${r.changed}` : ""}
                    </span>
                  </td>
                  <td className="py-2 pr-3 font-mono text-xs">
                    {r.previousReportId ? `${r.previousReportId} → ${r.currentReportId}` : "—"}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.products || "—"}</td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">
                    {r.scheduled ? "Daily" : "Check now"}
                    {r.emailed ? " · emailed" : ""}
                  </td>
                  <td className="py-2 text-right">
                    <Link href={`/measurement-checks/${r.id}`} className="text-primary hover:underline">
                      Open
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}
