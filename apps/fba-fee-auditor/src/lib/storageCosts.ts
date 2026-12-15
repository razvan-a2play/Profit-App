import { defaultMonth, loadMonthCosts } from "@platform/supply-chain-data/monthCosts";
import { DATA_DIR } from "./dataDir";
import { getGateway } from "./gateway";

/**
 * One month's storage costs, as /api/storage-costs returns them. Other server
 * code calls this directly: a request to our own address would have no
 * signed-in user and be refused.
 */
export function loadStorageCosts(month: string = defaultMonth(), refresh = false) {
  return loadMonthCosts(getGateway(), month, {
    dataDir: DATA_DIR,
    refresh,
    // Re-ask until the gateway has the month with refunds netted (signed charges).
    requireSigned: true,
  });
}

/** The same month for server code that needs the figures: throws instead of returning an error body. */
export async function storageCostsMonth(month?: string) {
  const { body } = await loadStorageCosts(month);
  if ("error" in body) throw new Error(String(body.error));
  return body;
}
