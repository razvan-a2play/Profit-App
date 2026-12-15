import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { getRun } from "@/lib/measurementRuns";
import { changeEmailHtml } from "@/lib/measurementChanges";
import { comparisonHtml } from "@/lib/reportComparison";
import { feeCheckHtml } from "@/lib/feeCheck";
import { clickUpTasksHtml } from "@/lib/clickupTasks";

export const dynamic = "force-dynamic";

/**
 * One saved check: what it found, and both Amazon reports side by side for
 * every product, so it can be verified. The HTML is the same the email uses,
 * built from escaped values.
 */
export default async function MeasurementCheckPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) notFound();
  const h = await headers();
  const origin = process.env.APP_URL?.replace(/\/+$/, "") || `http://${h.get("host") ?? "localhost:3002"}`;
  const when = new Date(run.ranAt).toLocaleString("en-US", { dateStyle: "full", timeStyle: "short" });

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <p className="mb-4 text-sm">
        <Link href="/measurement-checks" className="text-primary hover:underline">
          ← All checks
        </Link>
      </p>
      <h1 className="text-2xl font-semibold tracking-tight">Re-measure check</h1>
      <p className="mb-1 text-sm text-muted-foreground">
        {when} · {run.scheduled ? "daily run" : "Check now"}
        {run.emailed ? " · emailed" : ""}
      </p>
      <p className="mb-6 text-base">{run.message}</p>

      {run.changes && run.changes.length > 0 && (
        <div dangerouslySetInnerHTML={{ __html: changeEmailHtml(run.changes, origin) }} />
      )}

      {run.feeCheck && <div className="mb-6" dangerouslySetInnerHTML={{ __html: feeCheckHtml(run.feeCheck) }} />}
      {!!run.tasks?.length && <div className="mb-6" dangerouslySetInnerHTML={{ __html: clickUpTasksHtml(run.tasks) }} />}

      {run.comparison ? (
        <>
          <div dangerouslySetInnerHTML={{ __html: comparisonHtml(run.comparison) }} />
          <p className="mt-4 text-sm">
            <a href={`/api/measurement-alerts/runs/${run.id}/csv`} className="text-primary hover:underline">
              Download as CSV
            </a>
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          No side-by-side table for this check: there was no previous report to compare with, or it couldn&apos;t be
          loaded.
        </p>
      )}
    </main>
  );
}
