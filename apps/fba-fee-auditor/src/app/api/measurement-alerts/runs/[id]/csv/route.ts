import { getRun } from "@/lib/measurementRuns";
import { comparisonCsv } from "@/lib/reportComparison";

export const dynamic = "force-dynamic";

/** A saved check's side-by-side comparison as CSV. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run?.comparison) return new Response("Not found", { status: 404 });
  const c = run.comparison;
  return new Response(comparisonCsv(c), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="fee-reports-${c.previous.reportId}-vs-${c.current.reportId}.csv"`,
    },
  });
}
