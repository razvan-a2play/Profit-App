import { NextResponse, type NextRequest } from "next/server";
import { authRequired, companyGoogleEmail, isPublicPath, isScheduler, startedWithOAuth } from "@/lib/access";
import { applyCookies, authClient, authConfig, type SetCookie } from "@/lib/authClient";

/** Every page and every data request passes here; anything unproven is refused. */
export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const headers = new Headers(req.headers);
  headers.delete("x-user-email"); // ours to set, never the caller's

  if (!authRequired() || isPublicPath(pathname)) return NextResponse.next({ request: { headers } });
  if (isScheduler(req.method, pathname, req.headers.get("x-scheduler-key"))) {
    return NextResponse.next({ request: { headers } });
  }

  const isApi = pathname.startsWith("/api/");
  const changed: SetCookie[] = [];
  const refuse = (reason?: string) => {
    if (isApi) {
      return applyCookies(
        NextResponse.json({ error: "Your sign-in has ended. Reload the page to sign in again." }, { status: 401 }),
        changed,
      );
    }
    const to = new URL("/auth", process.env.APP_URL || req.nextUrl.origin);
    if (pathname !== "/" || search) to.searchParams.set("from", pathname + search);
    if (reason) to.searchParams.set("reason", reason);
    return applyCookies(NextResponse.redirect(to), changed);
  };

  const cfg = authConfig();
  if (!cfg) return refuse("setup");

  try {
    const supabase = authClient(cfg, req, (list) => {
      for (const c of list) req.cookies.set(c.name, c.value);
      changed.push(...list);
    });
    // getUser asks Supabase to verify the token; getSession then hands back
    // that same token, so its claims can be trusted.
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return refuse();
    const { data: s } = await supabase.auth.getSession();
    const email = companyGoogleEmail(data.user);
    if (!email || !startedWithOAuth(s.session?.access_token)) return refuse("domain");

    headers.set("cookie", req.cookies.toString()); // refreshed tokens, if any
    headers.set("x-user-email", email);
    return applyCookies(NextResponse.next({ request: { headers } }), changed);
  } catch {
    return refuse();
  }
}

export const config = { matcher: ["/((?!_next/static/|_next/image|favicon.ico).*)"] };
