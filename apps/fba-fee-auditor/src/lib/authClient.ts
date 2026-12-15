import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";

export interface SetCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

/** Sign-in settings, read when needed. Null when the server isn't set up. */
export function authConfig(): { url: string; key: string } | null {
  const url = process.env.AUTH_SUPABASE_URL;
  const key = process.env.AUTH_SUPABASE_ANON_KEY;
  return url && key ? { url, key } : null;
}

/** Supabase auth over the request's cookies; changed cookies go to `onSet`. */
export function authClient(cfg: { url: string; key: string }, req: NextRequest, onSet: (c: SetCookie[]) => void) {
  return createServerClient(cfg.url, cfg.key, {
    cookieOptions: { httpOnly: true, secure: (process.env.APP_URL ?? "").startsWith("https://"), sameSite: "lax", path: "/" },
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list: SetCookie[]) => onSet(list),
    },
  });
}

export function applyCookies(res: NextResponse, list: SetCookie[]): NextResponse {
  for (const { name, value, options } of list) res.cookies.set(name, value, options);
  return res;
}
