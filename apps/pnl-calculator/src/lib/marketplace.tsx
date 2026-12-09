"use client";

// Which Amazon marketplace the calculator and dashboard show: Amazon US or
// Amazon.ca. Per-browser setting, like the fee-schedule picker: it changes
// what you see, never what's saved on a product.

import { createContext, useContext, useEffect, useMemo, useState } from "react";

export type Marketplace = "US" | "CA";

const STORAGE_KEY = "pnl.marketplace";

interface MarketplaceContextValue {
  marketplace: Marketplace;
  setMarketplace: (m: Marketplace) => void;
}

const MarketplaceContext = createContext<MarketplaceContextValue | null>(null);

export function MarketplaceProvider({ children }: { children: React.ReactNode }) {
  const [marketplace, setState] = useState<Marketplace>("US");

  // Read after mount so server and client render the same first frame.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === "US" || stored === "CA") setState(stored);
    } catch {
      /* storage blocked: stay on US */
    }
  }, []);

  const value = useMemo<MarketplaceContextValue>(
    () => ({
      marketplace,
      setMarketplace: (m) => {
        setState(m);
        try {
          window.localStorage.setItem(STORAGE_KEY, m);
        } catch {
          /* ignore */
        }
      },
    }),
    [marketplace],
  );

  return <MarketplaceContext.Provider value={value}>{children}</MarketplaceContext.Provider>;
}

export function useMarketplace(): MarketplaceContextValue {
  return useContext(MarketplaceContext) ?? { marketplace: "US", setMarketplace: () => {} };
}

/** "Amazon US | Amazon.ca" switch for page headers. */
export function MarketplaceSwitch() {
  const { marketplace, setMarketplace } = useMarketplace();
  const option = (m: Marketplace, label: string) => (
    <button
      type="button"
      onClick={() => setMarketplace(m)}
      aria-pressed={marketplace === m}
      className={`px-3 h-8 rounded-sm text-sm font-medium transition-colors ${
        marketplace === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex items-center gap-0.5 rounded-md border border-input bg-background p-0.5" role="group" aria-label="Marketplace">
      {option("US", "Amazon US")}
      {option("CA", "Amazon.ca")}
    </div>
  );
}
