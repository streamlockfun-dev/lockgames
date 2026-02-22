"use client";

import { useEffect, useRef, useState } from "react";
import { lamportsToSol } from "@/lib/solana";

interface PotDisplayProps {
  amountLamports: number;
  label?: string;
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASSES = {
  sm: "text-lg",
  md: "text-xl sm:text-2xl",
  lg: "text-2xl sm:text-4xl",
};

export function PotDisplay({
  amountLamports,
  label = "Pot",
  size = "md",
}: PotDisplayProps) {
  const [displayValue, setDisplayValue] = useState(amountLamports);
  const targetRef = useRef(amountLamports);
  const animationRef = useRef<number | null>(null);

  useEffect(() => {
    targetRef.current = amountLamports;
    const start = displayValue;
    const diff = amountLamports - start;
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
  }, [amountLamports]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col items-center" aria-live="polite" aria-atomic="true">
      <span className="text-xs uppercase tracking-wider text-text-muted">
        {label}
      </span>
      <span
        className={`font-bold tabular-nums text-gold-primary ${SIZE_CLASSES[size]}`}
        aria-label={`${label}: ${lamportsToSol(displayValue)} SOL`}
      >
        {lamportsToSol(displayValue)} SOL
      </span>
    </div>
  );
}
