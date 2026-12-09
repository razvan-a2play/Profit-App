"use client";

import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Badge,
  cn,
} from "@platform/ui";
import { Loader2 } from "lucide-react";
import type { AwdAgeingReport, SkuAgeing } from "@/lib/awdAgeing";

const usd = (n: number | null | undefined, dp = 0) =>
  n == null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
      }).format(n);
const num = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n);
const month = (iso: string) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const day = (iso: string | null) =>
  iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "before history";

type Payload = AwdAgeingReport & {
  error?: string;
  receiptsComplete: boolean;
  receiptsMissingMonths: string[];
  historyMonths: number;
  forecastSource: string;
};

/** What to do about one SKU, in plain words. */
function action(s: SkuAgeing): { text: string; tone: "bad" | "warn" | "ok" } {
  const first = s.checkpoints[0];
  const laterIdx = s.checkpoints.findIndex((c) => c.agedAtPace > 0);
  const basis = s.outflowSource === "forecast" ? "on the 2027 forecast" : s.outflowSource === "fbaPace" ? "at the recent FBA pace (not in the forecast)" : "";
  if (first.agedAtPace > 0) {
    // How long the AGED units take to sell, not the whole stock. The aged rate
    // adds cents per unit per month, so a SKU that sells its aged units within
    // a year is far cheaper to sell through than to remove.
    const m = first.clearsInMonths;
    const cost =
      first.extraUntilCleared != null && first.extraUntilCleared >= 1
        ? ` (about ${usd(first.extraUntilCleared)} extra in all)`
        : "";
    if (m == null || m > 12) {
      const span = m == null ? "over 10 years, or never" : m > 24 ? `about ${Math.round(m / 12)} years` : `about ${Math.round(m)} months`;
      return {
        text: `${num(first.agedAtPace)} units aged on 1 Mar take ${span} to sell ${basis}${cost}, paying 2.5× storage the whole time. A removal or liquidation before 1 Mar is likely cheaper.`,
        tone: "bad",
      };
    }
    return {
      text: `${num(first.agedAtPace)} units aged on 1 Mar sell through in ${m < 1.5 ? "under a month or so" : `about ${Math.round(m)} months`} ${basis}${cost}. Cheaper to keep selling than to remove; hold new AWD inbound until they've cleared.`,
      tone: "warn",
    };
  }
  if (laterIdx > 0 && s.forecast2027 === 0) {
    return {
      text: `No sales forecast for 2027, and ${num(s.checkpoints[laterIdx].agedAtPace)} units cross 365 days by ${month(s.checkpoints[laterIdx].date)}. Remove, liquidate or plan sales before then.`,
      tone: "bad",
    };
  }
  if (laterIdx > 0) {
    return {
      text: `Clear of the aged tier on 1 Mar, but ${num(s.checkpoints[laterIdx].agedAtPace)} units cross 365 days by ${month(s.checkpoints[laterIdx].date)}.`,
      tone: "warn",
    };
  }
  if (s.checkpoints.some((c) => c.agedIfStill > 0)) {
    return { text: "Would age if sales stopped, but the current pace clears it in time.", tone: "ok" };
  }
  return { text: "No stock near 365 days.", tone: "ok" };
}

export function AwdAgeingDashboard() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    fetch("/api/awd-ageing")
      .then(async (r) => {
        const j = (await r.json()) as Payload;
        if (!r.ok || j.error) throw new Error(j.error ?? "Load failed");
        setData(j);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Load failed"));
  }, []);

  if (error) {
    return <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</div>;
  }
  if (!data) {
    return (
      <p className="text-sm text-muted-foreground">
        <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
        Reading AWD stock and receipt history from Amazon…
      </p>
    );
  }

  const start = data.totals[0];
  const peak = data.totals.reduce((a, b) => (b.extraMonthlyCost > a.extraMonthlyCost ? b : a), start);
  const affected = data.skus.filter((s) => s.checkpoints.some((c) => c.agedAtPace > 0));
  const rows = showAll ? data.skus : affected;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">From 1 March 2027</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-lg">
            <strong className="text-warning">+{usd(start?.extraMonthlyCost ?? 0)} a month</strong> on{" "}
            {num(start?.agedUnits ?? 0)} units already over 365 days old in AWD on the day the new tier starts
            {peak && peak.date !== start?.date && (
              <>
                , rising to <strong>+{usd(peak.extraMonthlyCost)}</strong> by {month(peak.date)} as more stock crosses
                the line
              </>
            )}
            .
          </p>
          <p className="text-muted-foreground">
            Amazon charges AWD stock older than 365 days 2.5× the standard rate from 1 March 2027 — $1.43 instead of
            $0.57 per cubic foot a month on the West Coast, $1.20 instead of $0.48 elsewhere. &ldquo;Extra&rdquo; is
            the difference: what the aged stock costs on top of what it costs you today.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-4">Month</th>
                  <th className="py-1 pr-4 text-right">Aged units</th>
                  <th className="py-1 pr-4 text-right">Aged stock costs</th>
                  <th className="py-1 text-right">Extra over today</th>
                </tr>
              </thead>
              <tbody>
                {data.totals.map((t) => (
                  <tr key={t.date} className="border-t">
                    <td className="py-1 pr-4">{month(t.date)}</td>
                    <td className="py-1 pr-4 text-right tabular-nums">{num(t.agedUnits)}</td>
                    <td className="py-1 pr-4 text-right tabular-nums">{usd(t.agedMonthlyCost)}</td>
                    <td className="py-1 text-right font-medium tabular-nums">+{usd(t.extraMonthlyCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            By SKU
            <Badge variant="outline">{affected.length} affected</Badge>
            <button className="text-xs font-normal text-primary hover:underline" onClick={() => setShowAll(!showAll)}>
              {showAll ? "Only affected" : `Show all ${data.skus.length} in AWD`}
            </button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">In AWD</TableHead>
                  <TableHead>Oldest stock</TableHead>
                  <TableHead className="text-right">Sells in 2027</TableHead>
                  <TableHead className="text-right">Aged 1 Mar</TableHead>
                  <TableHead className="text-right">Extra /mo 1 Mar</TableHead>
                  <TableHead>What to do</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => {
                  const a = action(s);
                  const c = s.checkpoints[0];
                  return (
                    <TableRow key={s.sku}>
                      <TableCell className="font-medium">{s.sku}</TableCell>
                      <TableCell className="text-right tabular-nums">{num(s.onHand)}</TableCell>
                      <TableCell className="text-xs">
                        {day(s.oldestDate)}
                        {s.beyondHistory > 0 && (
                          <div className="text-warning">{num(s.beyondHistory)} older than the history</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {s.forecast2027 != null ? (
                          num(s.forecast2027)
                        ) : (
                          <>
                            {s.outflowSource === "fbaPace" ? num(s.dailyOutflow * 365) : "—"}
                            <div className="text-xs text-warning">not in forecast</div>
                          </>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {num(c.agedAtPace)}
                        {c.agedIfStill > c.agedAtPace && (
                          <div className="text-xs text-muted-foreground">{num(c.agedIfStill)} if none sell</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {c.extraMonthlyCost != null ? `+${usd(c.extraMonthlyCost, 2)}` : "—"}
                      </TableCell>
                      <TableCell
                        className={cn(
                          "max-w-sm text-xs",
                          a.tone === "bad" && "text-destructive",
                          a.tone === "warn" && "text-warning",
                          a.tone === "ok" && "text-muted-foreground",
                        )}
                      >
                        {a.text}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">How this is worked out</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            <strong className="text-foreground">Age is estimated.</strong> Amazon shows each FNSKU&apos;s age only on
            the Seller Central AWD Inventory dashboard — no API or report carries it. So this dates the stock from
            every AWD receipt in the last {data.historyMonths} months (from {day(data.historyFrom)}), assuming stock
            leaves oldest first. Checked against Seller Central&apos;s own aged counts on 24 Nov 2026: exact for
            SPBATH0043 (4,128), SPPC260001 (1,680) and SPBATH0029 (700); about 750 too high for SPBATH0010, where
            Amazon has shipped some newer cases before older ones. Seller Central &rarr; Manage AWD inventory &rarr;
            &ldquo;Aged units&rdquo; filter is the source of truth.
          </p>
          <p>
            <strong className="text-foreground">Base rate.</strong> Smart Storage pays 10% less and Amazon-managed
            20% less. In Nov 2026 Seller Central showed every SKU &ldquo;Ineligible&rdquo; for the Smart Storage
            discount and all on manual replenishment, so the base rate is what you pay. Switching to automatic
            replenishment is what earns the discount.
          </p>
          <p>
            <strong className="text-foreground">Sales follow the forecast.</strong> Stock leaves AWD at each
            SKU&apos;s forecast units for the month ({data.forecastSource}), oldest first — so the December peak and
            the splash-pad summer drain AWD when they happen. A SKU the forecast doesn&apos;t list uses its recent FBA
            sales pace. Stock sitting in FBA sells before AWD&apos;s, so this runs a few weeks early. Volume is the
            master carton&apos;s cubic feet shared over its units, since AWD stores and bills whole cartons.
          </p>
          {!data.receiptsComplete && (
            <p className="text-warning">
              Still fetching receipt history for {data.receiptsMissingMonths.join(", ")}. Ages may be understated until
              it lands — reload in a minute.
            </p>
          )}
          {data.unpriced.length > 0 && (
            <p className="text-warning">
              No master-carton size in the Product Library for {data.unpriced.join(", ")}, so their cost can&apos;t be
              priced. Their aged units are still counted.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
