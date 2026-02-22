"use client";

import { useEffect, useState } from "react";

interface DrawRevealProps {
  winningNumbers: number[]; // 7 numbers: [main x6, bonus]
  onComplete?: () => void;
}

export function DrawReveal({ winningNumbers, onComplete }: DrawRevealProps) {
  const [revealedCount, setRevealedCount] = useState(0);

  useEffect(() => {
    if (revealedCount >= winningNumbers.length) {
      onComplete?.();
      return;
    }

    const timer = setTimeout(() => {
      setRevealedCount((c) => c + 1);
    }, 500);

    return () => clearTimeout(timer);
  }, [revealedCount, winningNumbers.length, onComplete]);

  const mainNumbers = winningNumbers.slice(0, 6);
  const bonusNumber = winningNumbers[6];

  return (
    <div className="flex flex-col items-center gap-4" aria-live="polite" aria-label="Winning numbers reveal">
      <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 md:gap-3">
        {mainNumbers.map((num, i) => (
          <div
            key={i}
            className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold transition-all duration-300 sm:h-11 sm:w-11 sm:text-lg md:h-14 md:w-14 md:text-xl ${
              i < revealedCount
                ? "scale-100 bg-red-primary text-white shadow-lg shadow-red-primary/30"
                : "scale-75 bg-bg-surface text-bg-surface"
            }`}
          >
            {i < revealedCount ? (
              <span className="lottery-number-enter">{String(num).padStart(2, "0")}</span>
            ) : (
              "?"
            )}
          </div>
        ))}

        <div className="mx-0.5 text-text-muted sm:mx-1">+</div>

        <div
          className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold transition-all duration-300 sm:h-11 sm:w-11 sm:text-lg md:h-14 md:w-14 md:text-xl ${
            revealedCount > 6
              ? "scale-100 bg-gold-primary text-bg-dark shadow-lg shadow-gold-primary/30"
              : "scale-75 bg-bg-surface text-bg-surface"
          }`}
        >
          {revealedCount > 6 ? (
            <span className="lottery-number-enter">
              {String(bonusNumber).padStart(2, "0")}
            </span>
          ) : (
            "?"
          )}
        </div>
      </div>

      {revealedCount < winningNumbers.length && (
        <p className="text-sm text-text-muted animate-pulse">
          Revealing numbers...
        </p>
      )}
    </div>
  );
}
