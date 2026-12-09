import { NextResponse } from "next/server";
import { getMeasurementAlertState, saveMeasurementAlertSettings } from "@/lib/measurementAlerts";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getMeasurementAlertState());
}

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/**
 * "Send to" takes one or more addresses, comma-separated - e.g. yours plus a
 * Slack channel's email address, so the alert also lands in the channel.
 */
export async function PUT(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; enabled?: unknown };
  let email: string | undefined;
  if (typeof body.email === "string") {
    const list = body.email
      .split(/[,;\s]+/)
      .map((e) => e.trim())
      .filter(Boolean);
    const bad = list.find((e) => !EMAIL.test(e));
    if (bad) {
      return NextResponse.json({ error: `"${bad}" doesn't look like an email address.` }, { status: 400 });
    }
    email = [...new Set(list)].join(", ");
  }
  return NextResponse.json(
    saveMeasurementAlertSettings({
      email,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
    }),
  );
}
