// Who may use the app. Pure functions, so the rules can be tested.
//
// Anyone can create an account in the shared Supabase project, so "signed in"
// proves nothing, and neither does an @a2playusa.com address typed into a
// sign-up form. What counts is a session started through Google, for an
// account whose Google identity is on the company domain.

export const COMPANY_DOMAIN = "a2playusa.com";

/**
 * On unless this is `next dev`, which only listens on this computer. A
 * production build is always locked; nothing can switch that off.
 */
export function authRequired(): boolean {
  return process.env.NODE_ENV !== "development" || process.env.AUTH_REQUIRED === "1";
}

interface AuthUser {
  identities?: Array<{ provider: string; identity_data?: Record<string, unknown> }> | null;
}

/** The company Google address on this account, or null. */
export function companyGoogleEmail(user: AuthUser | null | undefined): string | null {
  for (const id of user?.identities ?? []) {
    if (id.provider !== "google") continue;
    const email = id.identity_data?.email;
    if (typeof email !== "string" || id.identity_data?.email_verified !== true) continue;
    if (email.toLowerCase().endsWith(`@${COMPANY_DOMAIN}`)) return email.toLowerCase();
  }
  return null;
}

/**
 * Was this session started through Google (OAuth) rather than a password or an
 * emailed link? Only call with a token Supabase has just verified.
 */
export function startedWithOAuth(verifiedAccessToken: string | null | undefined): boolean {
  try {
    const part = (verifiedAccessToken ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")));
    return Array.isArray(claims.amr) && claims.amr.some((m: { method?: string }) => m?.method === "oauth");
  } catch {
    return false;
  }
}

/** The only requests the gateway's scheduler may make, with its own key. */
const SCHEDULER_PATHS = new Set([
  "/api/measurement-alerts/check",
  "/api/aged-report/send",
  "/api/awd-report/send",
]);
const MIN_KEY_LENGTH = 32;

export function isScheduler(method: string, pathname: string, sentKey: string | null, key = process.env.SCHEDULER_KEY): boolean {
  if (method !== "POST" || !SCHEDULER_PATHS.has(pathname)) return false;
  if (!key || key.length < MIN_KEY_LENGTH || !sentKey || sentKey.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ sentKey.charCodeAt(i);
  return diff === 0;
}

/** Open to anyone: the sign-in pages and the host's health check. */
const PUBLIC_PATHS = new Set(["/auth", "/auth/start", "/auth/callback", "/auth/signout", "/api/health"]);
export const isPublicPath = (pathname: string) => PUBLIC_PATHS.has(pathname);

/** A path on this site to return to after sign-in; anything else becomes "/". */
export function safeReturnPath(from: string | null | undefined): string {
  if (!from || !from.startsWith("/") || /[\\\u0000-\u001f]/.test(from) || from.startsWith("//")) return "/";
  if (from.startsWith("/auth") || from.startsWith("/api/")) return "/";
  return from;
}
