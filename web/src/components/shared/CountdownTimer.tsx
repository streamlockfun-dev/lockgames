"use client";

import { useEffect, useState } from "react";

interface CountdownTimerProps {
  targetTimestamp: number; // Unix timestamp in seconds
  onExpire?: () => void;
  className?: string;
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

export function CountdownTimer({
  targetTimestamp,
  onExpire,
  className = "",
}: CountdownTimerProps) {
  // Use null on first render so server and client render the same placeholder.
  // Only compute from Date.now() after mount to avoid hydration mismatch.
  const [remaining, setRemaining] = useState<number | null>(null);

  useEffect(() => {
    function tick() {
      const diff = Math.max(
        0,
        targetTimestamp - Math.floor(Date.now() / 1000)
      );
      setRemaining(diff);
      if (diff === 0) {
        onExpire?.();
      }
    }
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [targetTimestamp, onExpire]);

  // Server and first client paint: show consistent placeholder (avoids hydration mismatch).
  const hours = remaining !== null ? Math.floor(remaining / 3600) : 0;
  const minutes = remaining !== null ? Math.floor((remaining % 3600) / 60) : 0;
  const seconds = remaining !== null ? remaining % 60 : 0;

  return (
    <div
      className={`flex items-center gap-1 font-mono tabular-nums ${className}`}
      suppressHydrationWarning
      aria-live="polite"
      aria-atomic="true"
      aria-label={`${pad(hours)} hours ${pad(minutes)} minutes ${pad(seconds)} seconds remaining`}
      role="timer"
    >
      <span className="rounded bg-bg-surface px-2 py-1 text-gold-primary" aria-hidden="true">
        {pad(hours)}
      </span>
      <span className="text-text-muted" aria-hidden="true">:</span>
      <span className="rounded bg-bg-surface px-2 py-1 text-gold-primary" aria-hidden="true">
        {pad(minutes)}
      </span>
      <span className="text-text-muted" aria-hidden="true">:</span>
      <span className="rounded bg-bg-surface px-2 py-1 text-gold-primary" aria-hidden="true">
        {pad(seconds)}
      </span>
    </div>
  );
}
