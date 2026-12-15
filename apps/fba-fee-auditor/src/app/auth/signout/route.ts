import { NextResponse, type NextRequest } from "next/server";
import { applyCookies, authClient, authConfig, type SetCookie } from "@/lib/authClient";
import { publicOrigin } from "@/lib/publicOrigin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const changed: SetCookie[] = [];
  const cfg = authConfig();
  // This browser only: other A2 Play apps share the account and stay signed in.
  if (cfg) await authClient(cfg, req, (l) => changed.push(...l)).auth.signOut({ scope: "local" });
  return applyCookies(NextResponse.redirect(`${publicOrigin(req)}/auth`, 303), changed);
}
