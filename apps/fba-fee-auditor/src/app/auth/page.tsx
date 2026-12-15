import { COMPANY_DOMAIN, safeReturnPath } from "@/lib/access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · FBA Fee Auditor" };

const REASONS: Record<string, string> = {
  domain: `Use your @${COMPANY_DOMAIN} Google account. That account can't open this app.`,
  failed: "Google sign-in didn't finish. Please try again.",
  setup: "Sign-in isn't set up on this server yet, so the app stays locked.",
};

export default async function AuthPage({ searchParams }: { searchParams: Promise<{ from?: string; reason?: string }> }) {
  const { from, reason } = await searchParams;
  const back = safeReturnPath(typeof from === "string" ? from : null);
  const message = typeof reason === "string" ? REASONS[reason] : undefined;
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold tracking-tight">FBA Fee Auditor</h1>
        <p className="mt-1 text-sm text-muted-foreground">Sign in with your A2 Play Google account.</p>
        {message && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {message}
          </p>
        )}
        {/* A plain link: it leaves the site, so it must not be prefetched. */}
        <a
          href={`/auth/start${back === "/" ? "" : `?from=${encodeURIComponent(back)}`}`}
          className="mt-6 flex w-full items-center justify-center rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Continue with Google
        </a>
      </div>
    </main>
  );
}
