"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { caScheduleFor, findPackagingSavings, findSippOpportunity, findWeightSavings } from "@platform/calc";
import {
  CLOSE_CUT_CM,
  CLOSE_CUT_KG,
  describeGrow,
  describeSaving,
  describeWeightSaving,
} from "@/lib/packaging-text";
import Link from "next/link";
import { Button, Input, useToast } from "@platform/ui";
import {
  loadDashboardRows,
  type DashboardRow,
  type LibrarySource,
  type VersionStatus,
} from "@/lib/dashboard-data";
import { computeCanadaMetrics, computeMetrics, fbaInputFor } from "@/lib/dashboard-calc";
import { useFeeSchedule } from "@/lib/fee-schedule";
import { useMarketplace } from "@/lib/marketplace";
import { cadPerUsdOf, fmtCad, fmtUsd } from "@/lib/canada-pnl";

interface Overrides {
  [sku: string]: { desiredPrice?: number; caPrice?: number; tacosPercent?: number };
}

type StatusFilter = "all" | "live" | "withVersion" | "none";

export default function DashboardTable() {
  const { toast } = useToast();
  const { schedule } = useFeeSchedule();
  // Amazon US or Amazon.ca rows, from the switch at the top of the page.
  const { marketplace } = useMarketplace();
  const isCanada = marketplace === "CA";
  const caPeakEstimate = caScheduleFor(schedule).peakEstimate;
  const [rows, setRows] = useState<DashboardRow[] | null>(null);
  const [library, setLibrary] = useState<LibrarySource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Overrides>({});
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  useEffect(() => {
    let cancelled = false;
    loadDashboardRows()
      .then((r) => {
        if (cancelled) return;
        setRows(r.rows);
        setLibrary(r.library);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message ?? String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const counts = useMemo(() => {
    if (!rows) return { all: 0, live: 0, rd: 0, "h10-only": 0, none: 0 };
    return rows.reduce(
      (acc, r) => {
        acc.all++;
        acc[r.versionStatus]++;
        return acc;
      },
      { all: 0, live: 0, rd: 0, "h10-only": 0, none: 0 },
    );
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (!rows) return null;
    let r = rows;
    if (statusFilter === "live") r = r.filter((x) => x.versionStatus === "live");
    else if (statusFilter === "withVersion") r = r.filter((x) => x.versionStatus !== "none");
    else if (statusFilter === "none") r = r.filter((x) => x.versionStatus === "none");

    const q = search.trim().toLowerCase();
    if (q) {
      r = r.filter((x) => `${x.sku} ${x.asin ?? ""} ${x.productName}`.toLowerCase().includes(q));
    }
    return r;
  }, [rows, search, statusFilter]);

  const getDesiredPrice = (r: DashboardRow): number =>
    overrides[r.sku]?.desiredPrice ?? Number(r.versionData?.sellingPrice ?? 0);
  const getCaPrice = (r: DashboardRow): number =>
    overrides[r.sku]?.caPrice ?? Number(r.versionData?.caSellingPrice ?? 0);
  const getTacosPercent = (r: DashboardRow): number =>
    overrides[r.sku]?.tacosPercent ?? Number(r.versionData?.marketingTacosPercentage ?? 0);

  // FBA fee check per row, small changes only (box ≤2 cm smaller on one or
  // two sides, or ≤100 g lighter). Cached on everything that moves the fee,
  // so typing a price only re-checks that row.
  type RowCheck = { lines: string[]; best: { label: string; saving: number } | null };
  const packagingCache = useRef(new Map<string, RowCheck>());
  const packagingFor = (r: DashboardRow): RowCheck => {
    if (!r.versionData) return { lines: [], best: null };
    const input = fbaInputFor(r.versionData, getDesiredPrice(r));
    const key = JSON.stringify([schedule.id, input]);
    const cache = packagingCache.current;
    if (!cache.has(key)) {
      const box = findPackagingSavings(input, schedule, { maxReductionCm: CLOSE_CUT_CM });
      const weight = findWeightSavings(input, schedule, { maxReductionKg: CLOSE_CUT_KG });
      const p = r.versionData;
      const sipp = findSippOpportunity(input, schedule, {
        freightPerCbm: p.cbmCost ?? 0,
        storagePerCuftMonth:
          p.amazonFBAAVGFee ??
          ((p.amazonFBAStorageFeeNonPeak ?? 0) * 9 + (p.amazonFBAStorageFeePeak ?? 0) * 3) / 12,
        storageMonths: p.storageMonths ?? 1,
      });
      const sippOptions =
        sipp.kind === "certify"
          ? [{ label: "SIPP enrollment", saving: sipp.valuePerUnit, line: `Box qualifies for SIPP but isn't marked certified: enrolling saves $${sipp.valuePerUnit.toFixed(2)} per unit.` }]
          : sipp.kind === "grow" && sipp.grow.reduce((t, g) => t + g.byCm, 0) <= CLOSE_CUT_CM
            ? [{ label: "SIPP-size box", saving: sipp.savingPerUnit, line: `Make the ${describeGrow(sipp.grow)} to qualify for SIPP: saves $${sipp.savingPerUnit.toFixed(2)} per unit, net.` }]
            : [];
      const options = [
        ...sippOptions,
        ...weight.map((w) => ({ label: `${Math.round(w.byKg * 1000)} g lighter`, saving: w.savingPerUnit, line: describeWeightSaving(w) })),
        ...box.map((s) => ({ label: "smaller box", saving: s.savingPerUnit, line: describeSaving(s) })),
      ];
      const top = options.sort((a, b) => b.saving - a.saving)[0];
      cache.set(key, { lines: options.map((o) => o.line), best: top ? { label: top.label, saving: top.saving } : null });
    }
    return cache.get(key)!;
  };
  const packagingCount = isCanada ? 0 : (filteredRows ?? []).filter((r) => packagingFor(r).best).length;

  const setOverride = (
    sku: string,
    patch: Partial<{ desiredPrice: number; caPrice: number; tacosPercent: number }>,
  ) => {
    setOverrides((prev) => ({ ...prev, [sku]: { ...prev[sku], ...patch } }));
  };

  const resetOverrides = () => {
    setOverrides({});
    toast({ title: "Reset", description: "All price / TACOS edits reverted." });
  };

  if (error) {
    return (
      <div className="p-8">
        <p className="text-destructive">Failed to load dashboard: {error}</p>
      </div>
    );
  }
  if (!rows) {
    return <div className="p-8 text-muted-foreground">Loading SKUs…</div>;
  }
  if (rows.length === 0) {
    return (
      <div className="p-8">
        <p className="text-muted-foreground">
          No SKUs found. Add products in the Product Library or save a version in the calculator.
        </p>
      </div>
    );
  }

  const editedCount = Object.keys(overrides).length;

  return (
    <div className="w-full">
      {/* Toolbar */}
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <Input
          placeholder="Search SKU, ASIN, or product name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md"
        />
        <div className="flex gap-1 border rounded-md p-0.5 bg-muted/40 text-xs">
          <FilterButton
            active={statusFilter === "withVersion"}
            onClick={() => setStatusFilter("withVersion")}
          >
            Has data ({counts.live + counts.rd + counts["h10-only"]})
          </FilterButton>
          <FilterButton active={statusFilter === "live"} onClick={() => setStatusFilter("live")}>
            Live only ({counts.live})
          </FilterButton>
          <FilterButton active={statusFilter === "none"} onClick={() => setStatusFilter("none")}>
            Not costed ({counts.none})
          </FilterButton>
          <FilterButton active={statusFilter === "all"} onClick={() => setStatusFilter("all")}>
            All ({counts.all})
          </FilterButton>
        </div>
        <div className="text-sm text-muted-foreground">
          {filteredRows?.length ?? 0} shown
          {editedCount > 0 && (
            <>
              {" · "}
              <span className="text-warning font-medium">{editedCount} edited (local only)</span>
            </>
          )}
        </div>
        <div className="ml-auto flex gap-2">
          {editedCount > 0 && (
            <Button variant="outline" size="sm" onClick={resetOverrides}>
              Reset edits
            </Button>
          )}
          <Link href="/">
            <Button variant="outline" size="sm">Back to calculator</Button>
          </Link>
        </div>
      </div>

      {library?.state === "ok" && (
        <p className="mb-2 text-xs text-muted-foreground">
          Includes all {library.libraryCount} Product Library products (archived ones left out)
          {library.added > 0
            ? `; ${library.added} of them aren't in the P&L's own product table and show as Not costed until you cost them in the calculator.`
            : "."}
        </p>
      )}
      {library && library.state !== "ok" && (
        <p className="mb-2 text-sm font-medium text-amber-700">
          {library.state === "not-configured"
            ? "The Product Library isn't connected on this server, so products that are only in the Library are missing. Add PRODUCT_LIBRARY_SUPABASE_URL and PRODUCT_LIBRARY_SUPABASE_KEY to the app's Railway variables."
            : `Couldn't read the Product Library (${library.message}), so products that are only in the Library are missing. Reload to try again.`}
        </p>
      )}

      {packagingCount > 0 && (
        <p className="mb-2 text-sm font-medium text-emerald-700">
          {packagingCount} {packagingCount === 1 ? "SKU's" : "SKUs'"} FBA fee would drop with a small packaging
          change: a box up to {CLOSE_CUT_CM} cm smaller on one or two sides, up to {CLOSE_CUT_KG * 1000} g
          lighter, or a SIPP enrollment. Look for the green “saves” note under FBA fee and hover it for the
          exact change.
        </p>
      )}
      {isCanada && (
        <p className="mb-2 text-xs text-muted-foreground">
          Amazon.ca, in Canadian dollars ({schedule.label}). COGS and freight are converted at CA$
          {cadPerUsdOf(rows.find((r) => r.versionData)?.versionData ?? undefined)} per US$1 (Fees Configuration in the
          calculator). Products without an Amazon.ca price show no profit until you type one. Returns aren&apos;t
          included, as on the US view.
          {caPeakEstimate && <span className="text-amber-700"> FBA fees include estimated holiday peak fees. {caPeakEstimate}</span>}
        </p>
      )}
      {!isCanada && schedule.peakEstimate && (
        <p className="mb-2 text-xs text-amber-700">
          {schedule.label}: FBA fees marked <span className="font-semibold">est.</span> include estimated
          holiday peak fees, and so do Total Costs, Net Profit and Margin. {schedule.peakEstimate}
        </p>
      )}

      {/* Table */}
      <div className="border rounded-lg overflow-x-auto bg-card shadow-card">
        <table className="w-full text-sm">
          <thead className="bg-primary text-primary-foreground sticky top-0 z-10">
            <tr>
              <Th className="text-left w-10">#</Th>
              <Th className="text-left min-w-[220px]">Product Name</Th>
              <Th className="text-left">ASIN</Th>
              <Th className="text-left">SKU</Th>
              <Th>Status</Th>
              <Th className="text-left">Country</Th>
              {isCanada && <Th className="text-left">Ships from</Th>}
              <Th>{isCanada ? "Amazon.ca price (CA$)" : "Desired price"}</Th>
              <Th>COGS<br/><span className="font-normal normal-case opacity-70">app</span></Th>
              {!isCanada && <Th>COGS<br/><span className="font-normal normal-case opacity-70">Helium10</span></Th>}
              {!isCanada && <Th>Δ COGS</Th>}
              <Th>Referral</Th>
              <Th title={isCanada ? `${schedule.label}: Amazon.ca fulfilment fee + 3.5% fuel surcharge − SIPP, weighted 9 months non-peak / 3 peak` : `${schedule.label}: fulfillment fee for the price column + ${(schedule.fuelSurchargeRate * 100).toFixed(1)}% fuel surcharge − SIPP + lithium battery fee, weighted 9 months non-peak / 3 peak${schedule.peakEstimate ? " (peak estimated)" : ""}`}>
                FBA fee
              </Th>
              <Th>Ship&nbsp;+&nbsp;Storage</Th>
              <Th>MAX TACOS %</Th>
              <Th>TACOS $</Th>
              <Th>Total Costs</Th>
              <Th>Net Profit</Th>
              <Th>Margin %</Th>
            </tr>
          </thead>
          <tbody>
            {filteredRows!.map((row, idx) => {
              const edited = overrides[row.sku];
              const hasData = row.versionData !== null;
              if (isCanada) {
                const caPrice = getCaPrice(row);
                const tacos = getTacosPercent(row);
                const c = hasData && caPrice > 0 ? computeCanadaMetrics(row.versionData!, caPrice, tacos, schedule) : null;
                const band = !c ? "none" : c.netProfitPercent >= 25 ? "good" : c.netProfitPercent >= 15 ? "ok" : "bad";
                const bandCls = band === "good" ? "text-success" : band === "ok" ? "text-warning" : band === "bad" ? "text-destructive" : "text-muted-foreground";
                const route = row.versionData?.caFulfillment === "remote" ? "remote" : "ca-fba";
                return (
                  <tr key={row.sku} className={`border-t hover:bg-muted/40 ${edited ? "bg-warning-light/30" : ""} ${!hasData ? "opacity-70" : ""}`}>
                    <Td className="text-muted-foreground">{idx + 1}</Td>
                    <Td className="max-w-[280px]">
                      <div className="font-medium truncate" title={row.productName}>{row.productName}</div>
                      {row.supplier ? (
                        <div className="text-xs text-muted-foreground truncate" title={row.supplier}>{row.supplier}</div>
                      ) : (
                        row.libraryStatus && <div className="text-xs text-muted-foreground">Product Library · {row.libraryStatus}</div>
                      )}
                    </Td>
                    <Td className="font-mono text-xs">{row.asin ?? "—"}</Td>
                    <Td className="font-mono text-xs">{row.sku}</Td>
                    <Td><StatusBadge status={row.versionStatus} /></Td>
                    <Td>CA</Td>
                    <Td className="text-xs">{hasData ? (route === "remote" ? "US (Remote)" : "Canada") : "—"}</Td>
                    <Td>
                      {hasData ? (
                        <Input
                          type="number"
                          step="0.01"
                          value={caPrice || ""}
                          placeholder="CA$"
                          onChange={(e) => setOverride(row.sku, { caPrice: parseFloat(e.target.value) || 0 })}
                          className="h-8 w-24 text-right font-mono"
                        />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </Td>
                    <Td className="text-right font-mono">{c ? fmtCad(c.cogsCad) : "—"}</Td>
                    <Td className="text-right font-mono">{c ? fmtCad(c.referralFeeCad) : "—"}</Td>
                    <Td className="text-right font-mono" title={c?.unavailable ?? c?.peakEstimate ?? undefined}>
                      {c ? (c.unavailable ? <span className="font-sans text-xs text-destructive">no rate</span> : fmtCad(c.fbaFeeCad)) : "—"}
                      {c?.peakEstimate && !c.unavailable && <span className="ml-1 font-sans text-xs text-amber-700">est.</span>}
                    </Td>
                    <Td className="text-right font-mono">{c ? fmtCad(c.shippingStorageCad) : "—"}</Td>
                    <Td>
                      {hasData ? (
                        <Input
                          type="number"
                          step="0.1"
                          value={tacos}
                          onChange={(e) => setOverride(row.sku, { tacosPercent: parseFloat(e.target.value) || 0 })}
                          className="h-8 w-20 text-right font-mono"
                        />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </Td>
                    <Td className="text-right font-mono">{c ? fmtCad(c.tacosCad) : "—"}</Td>
                    <Td className="text-right font-mono">{c ? fmtCad(c.totalCostsCad) : "—"}</Td>
                    <Td className={`text-right font-mono font-semibold ${bandCls}`}>
                      {c ? (
                        <>
                          {fmtCad(c.netProfitCad)}
                          <span className="block text-xs font-normal text-muted-foreground">{fmtUsd(c.netProfitUsd)}</span>
                        </>
                      ) : hasData ? (
                        <span className="font-sans text-xs font-normal">no CA price</span>
                      ) : (
                        "—"
                      )}
                    </Td>
                    <Td className={`text-right font-mono font-semibold ${bandCls}`}>{c ? `${c.netProfitPercent.toFixed(1)}%` : "—"}</Td>
                  </tr>
                );
              }
              const desiredPrice = getDesiredPrice(row);
              const tacosPercent = getTacosPercent(row);
              const m = hasData
                ? computeMetrics(row.versionData!, desiredPrice, tacosPercent, schedule)
                : null;
              const marginBand =
                !m ? "none" : m.netProfitPercent >= 25 ? "good" : m.netProfitPercent >= 15 ? "ok" : "bad";

              return (
                <tr
                  key={row.sku}
                  className={`border-t hover:bg-muted/40 ${edited ? "bg-warning-light/30" : ""} ${
                    !hasData ? "opacity-70" : ""
                  }`}
                >
                  <Td className="text-muted-foreground">{idx + 1}</Td>
                  <Td className="max-w-[280px]">
                    <div className="font-medium truncate" title={row.productName}>
                      {row.productName}
                    </div>
                    {row.supplier ? (
                      <div
                        className="text-xs text-muted-foreground truncate"
                        title={row.supplier}
                      >
                        {row.supplier}
                      </div>
                    ) : (
                      row.libraryStatus && (
                        <div className="text-xs text-muted-foreground">Product Library · {row.libraryStatus}</div>
                      )
                    )}
                  </Td>
                  <Td className="font-mono text-xs">{row.asin ?? "—"}</Td>
                  <Td className="font-mono text-xs">{row.sku}</Td>
                  <Td>
                    <StatusBadge status={row.versionStatus} />
                  </Td>
                  <Td>US</Td>
                  <Td>
                    {hasData ? (
                      <Input
                        type="number"
                        step="0.01"
                        value={desiredPrice}
                        onChange={(e) =>
                          setOverride(row.sku, { desiredPrice: parseFloat(e.target.value) || 0 })
                        }
                        className="h-8 w-24 text-right font-mono"
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                  <Td className="text-right font-mono">{m ? fmt$(m.cogs) : "—"}</Td>
                  <Td
                    className="text-right font-mono"
                    title={
                      row.helium10?.fetchedAt
                        ? `Helium10 — fetched ${new Date(row.helium10.fetchedAt).toLocaleDateString()}`
                        : undefined
                    }
                  >
                    {row.helium10?.totalCogs != null ? fmt$(row.helium10.totalCogs) : "—"}
                  </Td>
                  <Td
                    className={`text-right font-mono text-xs ${deltaColor(m?.cogs, row.helium10?.totalCogs ?? null)}`}
                  >
                    {deltaLabel(m?.cogs, row.helium10?.totalCogs ?? null)}
                  </Td>
                  <Td className="text-right font-mono">{m ? fmt$(m.referralFee) : "—"}</Td>
                  <Td className="text-right font-mono" title={m?.peakEstimate ?? undefined}>
                    {m ? fmt$(m.fbaFee) : "—"}
                    {m?.peakEstimate && <span className="ml-1 font-sans text-xs text-amber-700">est.</span>}
                    {(() => {
                      const check = m ? packagingFor(row) : null;
                      if (!check?.best) return null;
                      return (
                        <span
                          className="block font-sans text-xs font-semibold text-emerald-700 cursor-help"
                          title={check.lines.join("\n")}
                        >
                          {check.best.label} saves ${check.best.saving.toFixed(2)}
                        </span>
                      );
                    })()}
                  </Td>
                  <Td className="text-right font-mono">{m ? fmt$(m.shippingStorage) : "—"}</Td>
                  <Td>
                    {hasData ? (
                      <Input
                        type="number"
                        step="0.1"
                        value={tacosPercent}
                        onChange={(e) =>
                          setOverride(row.sku, { tacosPercent: parseFloat(e.target.value) || 0 })
                        }
                        className="h-8 w-20 text-right font-mono"
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                  <Td className="text-right font-mono">{m ? fmt$(m.tacosDollar) : "—"}</Td>
                  <Td className="text-right font-mono">{m ? fmt$(m.totalCosts) : "—"}</Td>
                  <Td
                    className={`text-right font-mono font-semibold ${
                      marginBand === "good"
                        ? "text-success"
                        : marginBand === "ok"
                        ? "text-warning"
                        : marginBand === "bad"
                        ? "text-destructive"
                        : "text-muted-foreground"
                    }`}
                  >
                    {m ? fmt$(m.netProfit) : "—"}
                  </Td>
                  <Td
                    className={`text-right font-mono font-semibold ${
                      marginBand === "good"
                        ? "text-success"
                        : marginBand === "ok"
                        ? "text-warning"
                        : marginBand === "bad"
                        ? "text-destructive"
                        : "text-muted-foreground"
                    }`}
                  >
                    {m ? `${m.netProfitPercent.toFixed(1)}%` : "—"}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        Dashboard edits are a <strong>local what-if</strong> — they never touch saved snapshots.
        Status: <StatusBadge status="live" inline /> uses the latest live snapshot ·{" "}
        <StatusBadge status="rd" inline /> no live yet, R&amp;D plan shown ·{" "}
        <StatusBadge status="h10-only" inline /> no app version; row synthesised from Helium10 COGS + the product's box dimensions + default fees — type a desired price to see margin ·{" "}
        <StatusBadge status="none" inline /> no cost data anywhere yet: pick the SKU in the calculator to cost it.
        Margin colour: <span className="text-success">≥25%</span> ·{" "}
        <span className="text-warning">15–25%</span> ·{" "}
        <span className="text-destructive">&lt;15%</span>
      </p>
    </div>
  );
}

function Th({
  children,
  className = "",
  title,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <th
      title={title}
      className={`px-3 py-2 text-xs font-semibold uppercase tracking-wide whitespace-nowrap ${className}`}
    >
      {children}
    </th>
  );
}
function Td({
  children,
  className = "",
  title,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <td title={title} className={`px-3 py-2 align-middle whitespace-nowrap ${className}`}>
      {children}
    </td>
  );
}

function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 rounded-sm transition-colors ${
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function StatusBadge({ status, inline = false }: { status: VersionStatus; inline?: boolean }) {
  const cfg: Record<
    VersionStatus,
    { label: string; cls: string }
  > = {
    live: { label: "LIVE", cls: "bg-success/15 text-success border-success/30" },
    rd: { label: "R&D", cls: "bg-info/15 text-info border-info/30" },
    "h10-only": {
      label: "H10 ONLY",
      cls: "bg-warning/15 text-warning border-warning/30",
    },
    none: {
      label: "NOT COSTED",
      cls: "bg-muted text-muted-foreground border-border",
    },
  };
  const c = cfg[status];
  const size = inline ? "text-[10px] px-1.5 py-0" : "text-[11px] px-1.5 py-0.5";
  return (
    <span
      className={`inline-flex items-center font-semibold uppercase tracking-wide rounded border ${c.cls} ${size}`}
    >
      {c.label}
    </span>
  );
}

function deltaLabel(app: number | undefined, h10: number | null): string {
  if (app === undefined || h10 === null) return "—";
  const d = h10 - app;
  if (Math.abs(d) < 0.005) return "match";
  const sign = d > 0 ? "+" : "";
  const pct = app > 0 ? ` (${sign}${((d / app) * 100).toFixed(0)}%)` : "";
  return `${sign}${d.toFixed(2)}${pct}`;
}
function deltaColor(app: number | undefined, h10: number | null): string {
  if (app === undefined || h10 === null) return "text-muted-foreground";
  const d = h10 - app;
  if (Math.abs(d) < 0.005) return "text-muted-foreground";
  if (app > 0 && Math.abs(d / app) < 0.05) return "text-success";
  return "text-warning";
}

function fmt$(v: number): string {
  if (!Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  const n = Math.abs(v);
  return `${sign}$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
