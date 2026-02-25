"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";

/** Dispatch this event after any API call that changes the user's credit balance */
export const CREDITS_CHANGED_EVENT = "credits-changed";

/** Call this after credit-changing API calls (create table, join, settle, etc.) */
export function notifyCreditsChanged() {
  window.dispatchEvent(new Event(CREDITS_CHANGED_EVENT));
}

export function useCredits() {
  const { publicKey, connected } = useWallet();
  const [credits, setCredits] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchCredits = useCallback(async () => {
    if (!publicKey || !connected) {
      setCredits(null);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(
        `/api/credits/balance?wallet=${publicKey.toBase58()}`
      );
      if (res.ok) {
        const data = await res.json();
        setCredits(data.credits ?? 0);
      } else {
        setCredits(0);
      }
    } catch {
      setCredits(0);
    } finally {
      setLoading(false);
    }
  }, [publicKey, connected]);

  // Fetch on mount + when wallet changes
  useEffect(() => {
    fetchCredits();
  }, [fetchCredits]);

  // Re-fetch whenever a credit-changing action fires the event
  useEffect(() => {
    const handler = () => fetchCredits();
    window.addEventListener(CREDITS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(CREDITS_CHANGED_EVENT, handler);
  }, [fetchCredits]);

  return { credits, loading, refetch: fetchCredits };
}
