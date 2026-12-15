import { NextResponse, type NextRequest } from "next/server";
import { safeReturnPath } from "@/lib/access";
import { applyCookies, authClient, authConfig, type SetCookie } from "@/lib/authClient";
import { publicOrigin } from "@/lib/publicOrigin";

export const dynamic = "force-dynamic";

/** Back from Google. The middleware decides whether the account may come in. */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const cfg = authConfig();
  const code = req.nextUrl.searchParams.get("code");
  if (!cfg || !code) return NextResponse.redirect(`${origin}/auth?reason=${cfg ? "failed" : "setup"}`);
  const changed: SetCookie[] = [];
  const { error } = await authClient(cfg, req, (l) => changed.push(...l)).auth.exchangeCodeForSession(code);
  const to = error ? "/auth?reason=failed" : safeReturnPath(req.cookies.get("return-to")?.value);
  const res = applyCookies(NextResponse.redirect(`${origin}${to}`), changed);
  res.cookies.set("return-to", "", { path: "/auth", maxAge: 0 });
  return res;
}
