import { NextResponse } from "next/server";
import { loadAwdAgeing } from "@/lib/awdAgeingData";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request) {
  try {
    return NextResponse.json(await loadAwdAgeing(new URL(req.url).origin));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "AWD ageing failed." }, { status: 502 });
  }
}
