import { NextResponse } from "next/server";
import { defaultMonth } from "@platform/supply-chain-data/monthCosts";
import { getGateway } from "@/lib/gateway";
import { loadStorageCosts } from "@/lib/storageCosts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const month = url.searchParams.get("month") ?? defaultMonth();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ error: "month must look like 2026-08" }, { status: 400 });
  }
  try {
    getGateway();
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
  const { status, body } = await loadStorageCosts(month, url.searchParams.get("refresh") === "1");
  return NextResponse.json(body, { status });
}
