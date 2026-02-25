"use client";

import { useState, useEffect, useRef } from "react";
import { RANK_NAMES, SUIT_SYMBOLS, isRedSuit, type Suit } from "@/lib/cardUtils";

interface PlayingCardProps {
  rank?: number;       // 1-13
  suit?: Suit;
  faceUp?: boolean;
  size?: "sm" | "md" | "lg";
  animate?: boolean;   // trigger flip animation
  className?: string;
}

const SIZE_CLASSES = {
  sm: "w-10 h-[3.75rem] text-xs sm:w-12 sm:h-[4.5rem] sm:text-sm",
  md: "w-12 h-[4.5rem] text-sm sm:w-16 sm:h-24 sm:text-base",
  lg: "w-14 h-[5.25rem] text-base sm:w-20 sm:h-[7.5rem] sm:text-lg",
};

export function PlayingCard({
  rank,
  suit,
  faceUp = true,
  size = "md",
  animate = false,
  className = "",
}: PlayingCardProps) {
  const [flipped, setFlipped] = useState(!animate);
  const prevRankRef = useRef(rank);
  const prevSuitRef = useRef(suit);

  useEffect(() => {
    const cardChanged = prevRankRef.current !== rank || prevSuitRef.current !== suit;
    prevRankRef.current = rank;
    prevSuitRef.current = suit;

    if (animate && faceUp) {
      if (cardChanged && flipped) {
        // Card values changed while already face-up — replay the flip
        setFlipped(false);
        const timer = setTimeout(() => setFlipped(true), 300);
        return () => clearTimeout(timer);
      }
      const timer = setTimeout(() => setFlipped(true), 50);
      return () => clearTimeout(timer);
    }
    if (!faceUp) setFlipped(false);
  }, [animate, faceUp, rank, suit]);

  const suitSymbol = suit ? SUIT_SYMBOLS[suit] : "";
  const rankName = rank ? RANK_NAMES[rank] : "";
  const red = suit ? isRedSuit(suit) : false;
  const cardLabel = faceUp && rank && suit ? `${rankName} of ${suit}` : "Card face down";

  return (
    <div className={`card-flip ${SIZE_CLASSES[size]} ${className}`} aria-label={cardLabel} role="img">
      <div className={`card-flip-inner rounded-lg ${flipped && faceUp ? "flipped" : ""}`}>
        {/* Back face */}
        <div className="card-face flex items-center justify-center rounded-lg border border-red-primary bg-gradient-to-br from-red-primary to-red-dark" aria-hidden="true">
          <div className="h-[80%] w-[80%] rounded border border-gold-primary/40 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(207,181,59,0.1)_4px,rgba(207,181,59,0.1)_8px)]" />
        </div>

        {/* Front face */}
        <div className="card-back flex flex-col items-center justify-between rounded-lg border border-border bg-white p-1.5">
          <div
            className={`self-start text-xs font-bold leading-none ${
              red ? "text-[#C41E3A]" : "text-gray-900"
            }`}
          >
            <div>{rankName}</div>
            <div>{suitSymbol}</div>
          </div>
          <div
            className={`text-2xl ${
              size === "lg" ? "text-3xl" : size === "sm" ? "text-lg" : ""
            } ${red ? "text-[#C41E3A]" : "text-gray-900"}`}
          >
            {suitSymbol}
          </div>
          <div
            className={`rotate-180 self-end text-xs font-bold leading-none ${
              red ? "text-[#C41E3A]" : "text-gray-900"
            }`}
          >
            <div>{rankName}</div>
            <div>{suitSymbol}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
