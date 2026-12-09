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
import { CalendarClock } from "lucide-react";
import type { FeeChangeReport } from "@/lib/feeChange";

const usd = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

type Payload = (FeeChangeReport & { ready: true }) | { ready: false; message: string };

/**
 * What the next Amazon repricing does to each SKU, from Amazon's published
 * schedules, priced on Amazon's own measurements (what it will actually bill).
 */
export function FeeChangePanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch("/api/fee-change")
      .then((r) => r.json())
      .then(setData)
      .catch(() => {});
  }, []);

  if (!data) return null;
  if (!data.ready) {
    return (
      <p className="text-sm text-muted-foreground">
        <CalendarClock className="mr-1 inline h-4 w-4" />
        {data.message}
      </p>
    );
  }

  const when = new Date(data.to.effectiveFrom + "T00:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const shown = open ? data.rows : data.rows.slice(0, 8);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <CalendarClock className="h-4 w-4" />
          What changes on {when}
          <Badge variant="outline">
            {data.from.label} → {data.to.label}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          <strong className={data.monthlyImpact > 0 ? "text-warning" : "text-success"}>
            {data.monthlyImpact >= 0 ? "+" : ""}
            {usd(data.monthlyImpact)} a month
          </strong>{" "}
          in fulfilment fees at current sales — {data.dearer} SKU{data.dearer === 1 ? "" : "s"} dearer,{" "}
          {data.cheaper} cheaper, {data.unchanged} unchanged
          {data.tierMoves > 0 && `, ${data.tierMoves} moving size tier under the new tier rules`}.
        </p>
        <p className="text-xs text-muted-foreground">
          Priced on Amazon&apos;s own measurement of each SKU — what it will bill on the day — at non-peak rates on
          both sides, so the holiday premium isn&apos;t mistaken for the repricing. Fuel surcharge and SIPP
          discounts included. Monthly units from Amazon&apos;s inventory planning report.
        </p>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Size tier</TableHead>
                <TableHead className="text-right">Now</TableHead>
                <TableHead className="text-right">From {data.to.effectiveFrom}</TableHead>
                <TableHead className="text-right">Per unit</TableHead>
                <TableHead className="text-right">Units / mo</TableHead>
                <TableHead className="text-right">Per month</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.sku}>
                  <TableCell>
                    <div className="font-medium">{r.sku}</div>
                    {r.productName && (
                      <div className="max-w-xs truncate text-xs text-muted-foreground">{r.productName}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.tierChanged ? (
                      <span className="text-warning">
                        {r.tierFrom} → {r.tierTo}
                      </span>
                    ) : (
                      r.tierTo
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{usd(r.feeFrom)}</TableCell>
                  <TableCell className="text-right tabular-nums">{usd(r.feeTo)}</TableCell>
                  <TableCell
                    className={cn(
                      "text-right tabular-nums",
                      r.change > 0.005 && "text-warning",
                      r.change < -0.005 && "text-success",
                    )}
                  >
                    {r.change >= 0 ? "+" : ""}
                    {usd(r.change)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.monthlyUnits ?? "—"}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{usd(r.monthlyImpact)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {data.rows.length > 8 && (
          <button className="text-xs text-primary hover:underline" onClick={() => setOpen(!open)}>
            {open ? "Show fewer" : `Show all ${data.rows.length}`}
          </button>
        )}
      </CardContent>
    </Card>
  );
}
