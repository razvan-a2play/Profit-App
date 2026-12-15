import { afterEach, describe, expect, it, vi } from "vitest";
import { authRequired, companyGoogleEmail, isPublicPath, isScheduler, safeReturnPath, startedWithOAuth } from "./access";

const google = (email: string, verified: unknown = true) => ({ provider: "google", identity_data: { email, email_verified: verified } });
const token = (amr: unknown) => `h.${Buffer.from(JSON.stringify({ amr })).toString("base64url")}.s`;

describe("who may come in", () => {
  it("a company Google account", () => {
    expect(companyGoogleEmail({ identities: [google("Yaro@A2PlayUSA.com")] })).toBe("yaro@a2playusa.com");
  });

  it("not other domains, look-alikes or unverified addresses", () => {
    for (const e of ["x@gmail.com", "x@nota2playusa.com", "x@a2playusa.com.evil.com", "a2playusa.com"]) {
      expect(companyGoogleEmail({ identities: [google(e)] })).toBeNull();
    }
    expect(companyGoogleEmail({ identities: [google("x@a2playusa.com", false)] })).toBeNull();
    expect(companyGoogleEmail(null)).toBeNull();
  });

  it("not a company address typed into the open sign-up form", () => {
    const user = { email: "x@a2playusa.com", identities: [{ provider: "email", identity_data: { email: "x@a2playusa.com", email_verified: true } }] };
    expect(companyGoogleEmail(user)).toBeNull();
  });

  it("only sessions started through Google, not a password or emailed link", () => {
    expect(startedWithOAuth(token([{ method: "oauth", timestamp: 1 }]))).toBe(true);
    expect(startedWithOAuth(token([{ method: "password" }]))).toBe(false);
    expect(startedWithOAuth(token([{ method: "otp" }]))).toBe(false);
    for (const t of [null, "", "junk", "a.b.c", token(undefined)]) expect(startedWithOAuth(t)).toBe(false);
  });
});

describe("the scheduler's key", () => {
  const key = "k".repeat(40);
  it("opens only the three jobs, only as POST", () => {
    expect(isScheduler("POST", "/api/measurement-alerts/check", key, key)).toBe(true);
    expect(isScheduler("GET", "/api/measurement-alerts/check", key, key)).toBe(false);
    expect(isScheduler("POST", "/api/rate-card", key, key)).toBe(false);
  });
  it("refuses a wrong, missing, unset or short key", () => {
    const p = "/api/aged-report/send";
    expect(isScheduler("POST", p, "x".repeat(40), key)).toBe(false);
    expect(isScheduler("POST", p, null, key)).toBe(false);
    expect(isScheduler("POST", p, "", "")).toBe(false);
    expect(isScheduler("POST", p, "short", "short")).toBe(false);
  });
});

describe("the lock", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("is off only in local development", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_REQUIRED", "0");
    expect(authRequired()).toBe(true);
    vi.stubEnv("NODE_ENV", "development");
    expect(authRequired()).toBe(false);
    vi.stubEnv("AUTH_REQUIRED", "1");
    expect(authRequired()).toBe(true);
  });
  it("leaves only the sign-in pages and health check open", () => {
    expect(isPublicPath("/auth")).toBe(true);
    for (const p of ["/", "/auth/other", "/api/audit", "/measurement-checks"]) expect(isPublicPath(p)).toBe(false);
  });
  it("returns only to pages on this site", () => {
    expect(safeReturnPath("/measurement-checks/1?x=2")).toBe("/measurement-checks/1?x=2");
    for (const p of ["//evil.com", "/\\evil.com", "https://evil.com", "/auth", "/api/audit", "/\t/evil.com", null]) expect(safeReturnPath(p)).toBe("/");
  });
});
