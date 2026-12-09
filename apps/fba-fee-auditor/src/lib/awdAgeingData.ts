// Loads everything the AWD ageing report needs from the gateway and the
// Product Library. Shared by the AWD Ageing page and the monthly email.

import { getSellerCentralConfig } from "@/lib/env";
import { fetchCartonSpecs } from "@/lib/productLibrary";
import {
  assessAwdAgeing,
  AGED_TIER_FROM,
  type AwdAgeingReport,
  type AwdReceipt,
} from "@/lib/awdAgeing";
import { SALES_FORECAST, FORECAST_SOURCE } from "@/lib/salesForecast";

/** Months of receipt history to date stock against. Older stock reads as "beyond history". */
const HISTORY_MONTHS = 24;

/** The tier start, then each month to Dec 2027, so the report shows the charge through the year. */
function checkpoints(): string[] {
  const out: string[] = [];
  const d = new Date(AGED_TIER_FROM + "T00:00:00Z");
  for (let i = 0; i < 10; i++) {
    const c = new Date(d);
    c.setUTCMonth(c.getUTCMonth() + i);
    out.push(c.toISOString().slice(0, 10));
  }
  return out;
}

export async function gw(path: string) {
  const cfg = getSellerCentralConfig();
  if (!cfg)
    throw new Error(
      "Seller-central API not configured (SELLER_CENTRAL_API_URL / _API_KEY).",
    );
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      headers: { "X-API-Key": cfg.apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(100_000),
    });
  } catch {
    throw new Error(
      `The seller-central-api gateway at ${cfg.baseUrl} could not be reached. Start it and try again.`,
    );
  }
  if (res.status === 404) {
    throw new Error(
      `The gateway at ${cfg.baseUrl} doesn't have ${path.split("?")[0]} yet — it is running older code. Restart it to pick up the AWD ageing endpoints.`,
    );
  }
  if (!res.ok) throw new Error(`gateway ${path} → ${res.status}`);
  return res.json();
}

export interface AwdAgeingData extends AwdAgeingReport {
  receiptsComplete: boolean;
  receiptsMissingMonths: string[];
  historyMonths: number;
  forecastSource: string;
}

/** `origin`: this app's own base URL, for its storage-costs endpoint. */
export async function loadAwdAgeing(origin: string): Promise<AwdAgeingData> {
  const [receiptsRes, inventory, cartons] = await Promise.all([
    gw(`/awd/receipts?months=${HISTORY_MONTHS}`),
    gw(`/awd/inventory`),
    fetchCartonSpecs(),
  ]);

  // What is stored in AWD: available and reserved, matching Seller Central's
  // AWD inventory page. Outbound to FBA has left storage; inbound hasn't
  // arrived. Checked against Amazon's aged counts on 24 Nov 2026.
  const onHand: Record<string, number> = {};
  for (const row of inventory.rows ?? []) {
    const units = (row.available ?? 0) + (row.reserved ?? 0);
    if (units > 0) onHand[row.sku] = units;
  }

  // Outflow: the sales forecast, month by month. AWD feeds FBA, so sales are
  // the pace stock leaves AWD. Recent FBA pace is the fallback for a SKU the
  // forecast doesn't list.
  const dailyOutflow: Record<string, number> = {};
  try {
    const costs = await fetch(`${origin}/api/storage-costs`, {
      cache: "no-store",
    }).then((r) => r.json());
    for (const p of costs.planning ?? []) {
      if (p.sku && p.units_shipped_t90 != null) {
        dailyOutflow[String(p.sku).trim().toLowerCase()] =
          p.units_shipped_t90 / 90;
      }
    }
  } catch {
    /* the "if nothing moves" figure still stands */
  }

  const cuftPerUnit: Record<string, number> = {};
  for (const [k, c] of Object.entries(cartons)) cuftPerUnit[k] = c.cuftPerUnit;

  const report = assessAwdAgeing({
    asOf: new Date().toISOString().slice(0, 10),
    checkpoints: checkpoints(),
    onHand,
    receipts: (receiptsRes.receipts ?? []) as AwdReceipt[],
    cuftPerUnit,
    dailyOutflow,
    forecast: SALES_FORECAST,
  });

  return {
    ...report,
    receiptsComplete: Boolean(receiptsRes.complete),
    receiptsMissingMonths: receiptsRes.missing_months ?? [],
    historyMonths: HISTORY_MONTHS,
    forecastSource: FORECAST_SOURCE,
  };
}
