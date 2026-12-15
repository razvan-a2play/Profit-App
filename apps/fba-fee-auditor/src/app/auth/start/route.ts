import { NextResponse, type NextRequest } from "next/server";
import { COMPANY_DOMAIN, safeReturnPath } from "@/lib/access";
import { applyCookies, authClient, authConfig, type SetCookie } from "@/lib/authClient";
import { publicOrigin } from "@/lib/publicOrigin";

export const dynamic = "force-dynamic";

/** Send the person to Google, and remember which page they wanted. */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const cfg = authConfig();
  if (!cfg) return NextResponse.redirect(`${origin}/auth?reason=setup`);
  const changed: SetCookie[] = [];
  const { data, error } = await authClient(cfg, req, (l) => changed.push(...l)).auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback`,
      skipBrowserRedirect: true,
      queryParams: { hd: COMPANY_DOMAIN, prompt: "select_account" },
    },
  });
  if (error || !data.url) return NextResponse.redirect(`${origin}/auth?reason=failed`);
  const res = applyCookies(NextResponse.redirect(data.url), changed);
  res.cookies.set("return-to", safeReturnPath(req.nextUrl.searchParams.get("from")), {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax",
    path: "/auth",
    maxAge: 600,
  });
  return res;
}
