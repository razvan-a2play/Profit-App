import fs from "node:fs";
import { NextResponse } from "next/server";
import { authConfig } from "@/lib/authClient";
import { DATA_DIR } from "@/lib/dataDir";

export const dynamic = "force-dynamic";

/**
 * For the host's deploy check: a release that can't sign people in, or that
 * would write its history to a disk that gets wiped, must not go live.
 */
export function GET() {
  let ok = process.env.NODE_ENV === "development" || Boolean(authConfig() && process.env.APP_URL && process.env.DATA_DIR);
  try {
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
  } catch {
    ok = false;
  }
  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
