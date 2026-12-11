"use client";

import { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Button,
  Input,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@platform/ui";
import { Loader2, Ruler } from "lucide-react";
import { toast } from "sonner";
import type { MeasurementCheckResult } from "@/lib/measurementAlerts";
import { VERDICT_TEXT, type MeasurementChange } from "@/lib/measurementChanges";

interface State {
  email: string;
  enabled: boolean;
  lastReportId: string | null;
  trackedSkus: number;
  lastResult: MeasurementCheckResult | null;
  clickUp: { configured: boolean; raised: number };
}

const dims = (c: MeasurementChange["now"]["sides"]) =>
  c ? `${c.longest.toFixed(1)}×${c.median.toFixed(1)}×${c.shortest.toFixed(1)}` : "—";
const lb = (w: number | null) => (w == null ? "—" : `${w.toFixed(2)} lb`);
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Email when Amazon re-measures a product. Amazon's fee report carries its own
 * measurement of every SKU; each new report is compared with the last one
 * alerted on, and any change in dimensions, weight or size tier is emailed
 * alongside the real box from the Product Library.
 */
export function MeasurementAlerts() {
  const [state, setState] = useState<State | null>(null);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    fetch("/api/measurement-alerts")
      .then((r) => r.json())
      .then((s: State) => {
        setState(s);
        setEmail(s.email);
      })
      .catch(() => toast.error("Couldn't load measurement alert settings."));
  }, []);

  const save = async (patch: Partial<Pick<State, "email" | "enabled">>) => {
    setSaving(true);
    try {
      const res = await fetch("/api/measurement-alerts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Save failed");
      setState(body);
      toast.success("Saved.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const check = async () => {
    setChecking(true);
    try {
      const r = (await fetch("/api/measurement-alerts/check?force=1", { method: "POST" }).then((x) =>
        x.json(),
      )) as MeasurementCheckResult;
      setState((s) => (s ? { ...s, lastResult: r, lastReportId: r.reportId ?? s.lastReportId } : s));
      if (r.outcome === "error") toast.error(r.message);
      else toast.success(r.message);
    } finally {
      setChecking(false);
    }
  };

  if (!state) {
    return (
      <Card className="mb-6">
        <CardContent className="pt-6 text-sm text-muted-foreground">
          <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…
        </CardContent>
      </Card>
    );
  }

  const r = state.lastResult;
  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Ruler className="h-4 w-4" />
          When Amazon re-measures a product
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          Each day the gateway asks Amazon for a fresh fee report. Any SKU whose dimensions, weight or size tier
          changed since the last report is emailed to you: Amazon before and now, your Product Library box, the fee, and
          what the difference costs a year. When nothing changed you still get a short daily email saying so, or why
          the check couldn&apos;t run. Covers every product in Amazon&apos;s fee report, except ones archived in the
          Library. Fee changes alone (new rates, peak season) don&apos;t count. &ldquo;Check now&rdquo; only emails
          when something changed. Runs only while this app and the gateway are running.
        </p>

        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[260px] flex-1 space-y-1">
            <Label htmlFor="ma-email">
              Send to{" "}
              <span className="font-normal text-muted-foreground">
                — separate addresses with commas; a Slack channel&apos;s email address posts it to the channel
              </span>
            </Label>
            <Input id="ma-email" type="text" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <Button variant="outline" disabled={saving || email.trim() === state.email} onClick={() => save({ email })}>
            Save addresses
          </Button>
          <label className="flex items-center gap-2 pb-2">
            <input
              type="checkbox"
              checked={state.enabled}
              disabled={saving || (!state.enabled && !state.email)}
              onChange={(e) => save({ enabled: e.target.checked })}
            />
            Email me changes
          </label>
          <Button disabled={checking} onClick={check}>
            {checking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Check now
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          {state.trackedSkus > 0
            ? `Watching ${state.trackedSkus} SKUs, against fee report ${state.lastReportId}.`
            : "Nothing recorded yet: the first check records Amazon's current measurements, and changes are emailed from the next report on."}
        </p>

        <p className="text-xs text-muted-foreground">
          {state.clickUp.configured
            ? `ClickUp tasks are on: one task per SKU when Amazon charges more than your box should cost, or re-measures it. ${state.clickUp.raised} raised so far.`
            : "ClickUp tasks are off: add CLICKUP_API_TOKEN to .env.local and restart the app."}
        </p>

        {r && (
          <div className="space-y-2 rounded-md border p-3">
            <p>
              <span className="text-muted-foreground">Last check {when(r.ranAt)}:</span> {r.message}
              {r.outcome === "alerted" && (
                <>
                  {r.emailed ? " Emailed." : <span className="text-warning"> Not emailed ({r.emailError}).</span>}
                </>
              )}
            </p>
            <p className="space-x-3 text-xs">
              {r.runId && (
                <a href={`/measurement-checks/${r.runId}`} className="text-primary hover:underline">
                  Open this check
                </a>
              )}
              <a href="/measurement-checks" className="text-primary hover:underline">
                All past checks
              </a>
              {r.changes && r.changes.length > 0 && (
                <a href="/api/measurement-alerts/preview" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                  Preview the email
                </a>
              )}
            </p>
            {r.changes && r.changes.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>Amazon before</TableHead>
                    <TableHead>Amazon now</TableHead>
                    <TableHead>Your box</TableHead>
                    <TableHead>What it means</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {r.changes.map((c) => (
                    <TableRow key={c.sku}>
                      <TableCell className="font-medium">{c.sku}</TableCell>
                      <TableCell className="text-xs tabular-nums">
                        {dims(c.before.sides)} in, {lb(c.before.weightLb)}
                        <br />
                        {c.before.tier}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">
                        {dims(c.now.sides)} in, {lb(c.now.weightLb)}
                        <br />
                        {c.now.tier}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">
                        {dims(c.realSides)} in, {lb(c.realWeightLb)}
                        <br />
                        {c.correctTier ?? "—"}
                      </TableCell>
                      <TableCell className="text-xs">
                        {c.overPerUnit > 0.004 && (
                          <strong className="text-destructive">
                            ${c.overPerUnit.toFixed(2)}/unit
                            {c.overPerYear != null ? `, ~$${c.overPerYear.toLocaleString("en-US")}/yr. ` : ". "}
                          </strong>
                        )}
                        {VERDICT_TEXT[c.verdict]}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
