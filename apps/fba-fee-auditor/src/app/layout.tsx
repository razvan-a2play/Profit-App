import type { Metadata } from "next";
import { headers } from "next/headers";
import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "FBA Fee Auditor",
  description:
    "Compare Amazon's measured FBA fees against your real box measurements and flag where you're being overcharged.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const email = (await headers()).get("x-user-email"); // set by the middleware only
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        {email && (
          <form
            action="/auth/signout"
            method="post"
            className="mx-auto flex max-w-6xl justify-end gap-3 px-6 pt-3 text-xs text-muted-foreground"
          >
            <span>{email}</span>
            <button type="submit" className="underline-offset-2 hover:text-foreground hover:underline">
              Sign out
            </button>
          </form>
        )}
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
