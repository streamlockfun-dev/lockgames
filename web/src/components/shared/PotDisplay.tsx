"use client";

import { useEffect, useRef, useState } from "react";
import { formatGameTokens } from "@/lib/solana";

interface PotDisplayProps {
  /** Amount in $GAME base units (bigint or number). */
  amount: number | bigint;
  label?: string;
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
  sm: "text-lg",
  md: "text-xl sm:text-2xl",
  lg: "text-2xl sm:text-4xl",
};

export function PotDisplay({
  amount,
  label = "Pot",
  size = "md",
}: PotDisplayProps) {
  const numAmount = Number(amount);
  const [displayValue, setDisplayValue] = useState(numAmount);
  const targetRef = useRef(numAmount);
  const animationRef = useRef<number | null>(null);

  useEffect(() => {
    targetRef.current = numAmount;
    const start = displayValue;
    const diff = numAmount - start;
    if (diff === 0) return;

    const duration = 400;
    const startTime = performance.now();

    function animate(now: number) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(start + diff * eased));

      if (progress < 1) {
        animationRef.current = requestAnimationFrame(animate);
      }
    }

    animationRef.current = requestAnimationFrame(animate);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [numAmount]); // eslint-disable-line react-hooks/exhaustive-deps

  const formatted = formatGameTokens(displayValue);

  return (
    <div className="flex flex-col items-center" aria-live="polite" aria-atomic="true">
      <span className="text-xs uppercase tracking-wider text-text-muted">
        {label}
      </span>
      <span
        className={`font-bold tabular-nums text-gold-primary ${SIZE_CLASSES[size]}`}
        aria-label={`${label}: ${formatted} $GAME`}
      >
        {formatted} $GAME
      </span>
    </div>
  );
}
