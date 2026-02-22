"use client";

import { useCallback } from "react";
import { LOTTERY_NUMBERS_COUNT, LOTTERY_MAX_NUMBER } from "@/constants";

interface NumberGridProps {
  selected: number[];
  onToggle: (num: number) => void;
  winningMain?: number[];
  bonusNumber?: number;
  disabled?: boolean;
}

export function NumberGrid({
  selected,
  onToggle,
  winningMain,
  bonusNumber,
  disabled = false,
}: NumberGridProps) {
  const handleClick = useCallback(
    (num: number) => {
      if (disabled) return;
      if (selected.includes(num) || selected.length < LOTTERY_NUMBERS_COUNT) {
        onToggle(num);
      }
    },
    [selected, onToggle, disabled]
  );

  return (
    <div role="group" aria-label="Pick lottery numbers" className="grid grid-cols-7 gap-1.5 sm:gap-2">
      {Array.from({ length: LOTTERY_MAX_NUMBER }, (_, i) => i + 1).map(
        (num) => {
          const isSelected = selected.includes(num);
          const isWinningMain = winningMain?.includes(num);
          const isBonus = bonusNumber === num;
          const isFull =
            selected.length >= LOTTERY_NUMBERS_COUNT && !isSelected;

          let classes =
            "flex aspect-square items-center justify-center rounded-lg text-xs font-semibold transition-[background-color,color,transform,box-shadow] sm:text-sm md:text-base focus-visible:ring-2 focus-visible:ring-gold-primary";

          if (isWinningMain) {
            classes +=
              " bg-red-primary text-white ring-2 ring-red-light shadow-lg";
          } else if (isBonus) {
            classes +=
              " bg-gold-primary text-bg-dark ring-2 ring-gold-light shadow-lg";
          } else if (isSelected) {
            classes +=
              " bg-gold-primary text-bg-dark shadow-md scale-110";
          } else if (isFull || disabled) {
            classes += " bg-bg-surface text-text-muted opacity-50 cursor-not-allowed";
          } else {
            classes +=
              " bg-bg-surface text-text-primary hover:bg-border hover:text-gold-primary cursor-pointer";
          }

          return (
            <button
              key={num}
              onClick={() => handleClick(num)}
              disabled={disabled || (isFull && !isSelected)}
              aria-pressed={isSelected}
              aria-label={`Number ${num}`}
              className={classes}
            >
              {num}
            </button>
          );
        }
      )}
    </div>
  );
}
