"use client";

import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from "@platform/ui";
import { Loader2, Receipt } from "lucide-react";
import type { ChargedFeesResult, ChargedSku, ChargedRow } from "@/lib/chargedFees";

const usd = (n: number | null | undefined, dp = 2) =>
  n == null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      }).format(n);
const monthName = (m: string) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

type Payload = ChargedFeesResult & { pending: string[]; unsupported: string[]; error?: string };

/** One cell per month: what was charged, coloured by how it compares. */
function MonthCell({ r }: { r: ChargedRow | undefined }) {
  if (!r) return <TableCell className="text-center text-xs text-muted-foreground/50">·</TableCell>;
  const range = r.correctLow === r.correctHigh ? usd(r.correctHigh) : `${usd(r.correctLow)}–${usd(r.correctHigh)}`;
  return (
    <TableCell
      className={cn(
        "text-right text-xs tabular-nums",
        r.kind === "spike" && "bg-destructive/10 font-semibold text-destructive",
        r.kind === "drift" && "text-warning",
        r.kind === "under" && "text-info",
      )}
      title={`${monthName(r.month)}: ${r.units} units at avg ${usd(r.avgPrice)}. Charged ${usd(r.chargedPerUnit)}/unit; correct for your box ${range}.${r.overTotal > 0 ? ` ${usd(r.overTotal)} over.` : ""}`}
    >
      {usd(r.chargedPerUnit)}
    </TableCell>
  );
}

/**
 * What Amazon actually took to fulfil each unit, month by month, against what
 * the real box should cost at that month's rates. Reads Amazon's own charges
 * (Finances API), so a gap here is money already paid, not an estimate.
 */
export function ChargedFeesPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    fetch("/api/charged-fees?months=12")
      .then(async (r) => {
        const j = (await r.json()) as Payload;
        if (!r.ok || j.error) throw new Error(j.error ?? "Load failed");
        setData(j);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Load failed"));
  }, []);

  if (error) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6 text-sm text-destructive">Couldn&apos;t read what Amazon charged: {error}</CardContent>
      </Card>
    );
  }
  if (!data) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6 text-sm text-muted-foreground">
          <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
          Reading what Amazon charged per order…
        </CardContent>
      </Card>
    );
  }

  const months = data.months;
  const flagged = data.skus.filter((s) => s.spikeTotal > 0);
  const rows: ChargedSku[] = showAll ? data.skus : flagged;
  const spikeMonths = flagged.flatMap((s) => s.months.filter((m) => m.kind === "spike"));

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <Receipt className="h-4 w-4" />
          What Amazon actually charged
          <span className="text-sm font-normal text-muted-foreground">
            {monthName(months[0])} – {monthName(months[months.length - 1])}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-lg">
          {data.totalSpikes > 0 ? (
            <>
              <strong className="text-destructive">{usd(data.totalSpikes, 0)}</strong> charged above the correct
              fulfilment fee in {spikeMonths.length} month{spikeMonths.length === 1 ? "" : "s"} across{" "}
              {flagged.length} SKU{flagged.length === 1 ? "" : "s"} — worth a case with Amazon.
            </>
          ) : (
            <>No month where Amazon charged clearly above the correct fee.</>
          )}
        </p>
        <p className="text-muted-foreground">
          Each month&apos;s FBA fulfilment fees from Amazon&apos;s Finances data (US orders), divided by units shipped,
          against what your Product Library box should cost at that month&apos;s rates.{" "}
          <span className="font-medium text-destructive">Red</span> is a month at least $0.10 a unit and $
          {25} over; <span className="text-warning">amber</span> a few cents over (some orders billed high);{" "}
          <span className="text-info">blue</span> Amazon charged less. A month spanning a rate change, or an average
          price near $10, is judged on the dearer rate, so a rate change never shows as an overcharge. Of{" "}
          {usd(data.totalCharged, 0)} in fulfilment fees, {usd(data.totalOver, 0)} sat above the correct fee in all.
        </p>

        <div className="flex items-center gap-2">
          <Badge variant="outline">{flagged.length} with a red month</Badge>
          <button className="text-xs text-primary hover:underline" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Only SKUs with a red month" : `Show all ${data.skus.length}`}
          </button>
        </div>

        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">Correct now</TableHead>
                  {months.map((m) => (
                    <TableHead key={m} className="text-right text-xs">
                      {monthName(m).replace(" 20", " '")}
                    </TableHead>
                  ))}
                  <TableHead className="text-right">Red months</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => {
                  const byMonth = new Map(s.months.map((r) => [r.month, r]));
                  const latest = s.months[0];
                  return (
                    <TableRow key={s.sku}>
                      <TableCell className="font-medium">{s.sku}</TableCell>
                      <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                        {latest ? usd(latest.correctHigh) : "—"}
                      </TableCell>
                      {months.map((m) => (
                        <MonthCell key={m} r={byMonth.get(m)} />
                      ))}
                      <TableCell className="text-right font-semibold tabular-nums">
                        {s.spikeTotal > 0 ? usd(s.spikeTotal, 0) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {spikeMonths.length > 0 && (
          <div className="space-y-1 rounded-md border p-3 text-xs">
            <p className="font-medium">For each red month, the case to open</p>
            {spikeMonths
              .sort((a, b) => b.overTotal - a.overTotal)
              .map((r) => (
                <p key={r.sku + r.month} className="text-muted-foreground">
                  <strong className="text-foreground">{r.sku}</strong>, {monthName(r.month)}: {r.units.toLocaleString()}{" "}
                  units charged {usd(r.chargedPerUnit)} on average against {usd(r.correctHigh)} for the box as packed (
                  {r.correctTier}) — {usd(r.overPerUnit)} a unit, {usd(r.overTotal, 0)}. Ask Amazon which measurement it
                  billed that month and to refund the difference; Amazon decides how far back it will go.
                </p>
              ))}
          </div>
        )}

        {(data.unmeasured.length > 0 || data.pending.length > 0 || data.unsupported.length > 0) && (
          <div className="space-y-1 text-xs text-muted-foreground">
            {data.unmeasured.length > 0 && (
              <p className="text-warning">
                Not checked — no box measurement in the Product Library: {data.unmeasured.join(", ")}.
              </p>
            )}
            {data.pending.length > 0 && (
              <p>Still reading Amazon&apos;s charges for {data.pending.map(monthName).join(", ")} — reload in a few minutes.</p>
            )}
            {data.unsupported.length > 0 && (
              <p>
                {data.unsupported.map(monthName).join(", ")} left out: they include days before 15 Jan 2026, the
                earliest Amazon rate schedule this app holds.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
