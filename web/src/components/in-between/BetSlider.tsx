"use client";

import { useCallback, useRef, useState } from "react";
import { formatCredits } from "@/lib/solana";
import { LOCK_TOKEN_DECIMALS } from "@/constants";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;
const MIN_BET_DISPLAY = 0.1;
const MIN_BET_UNITS = MIN_BET_DISPLAY * CREDIT_UNIT;
const STEP_UNITS = 0.1 * CREDIT_UNIT; // slider granularity: 0.1 credits

interface BetSliderProps {
  maxBet: bigint; // pot in credits base units
  playerCredits: number | null; // player's Supabase credits (human-readable, e.g. 5.2)
  onPlaceBet: (amount: bigint, direction?: "up" | "down") => void;
  onSkip: () => void;
  disabled?: boolean;
  betting?: boolean;
  isPair?: boolean;
  initialBet?: number; // cached credits base units from previous round
}

export function BetSlider({
  maxBet,
  playerCredits,
  onPlaceBet,
  onSkip,
  disabled = false,
  betting = false,
  isPair = false,
  initialBet,
}: BetSliderProps) {
  // Cap max bet: player must be able to cover 2x (post penalty), so max safe bet = credits / 2
  const potNumber = Number(maxBet);
  const maxAffordable =
    playerCredits != null
      ? Math.floor((playerCredits / 2) * 10) / 10 * CREDIT_UNIT // floor to 0.1 credit increments
      : potNumber;
  const maxNumber = Math.min(potNumber, maxAffordable);
  const cantAffordPot = maxNumber < potNumber;
  const minBet = Math.min(MIN_BET_UNITS, maxNumber);
  const [value, setValue] = useState(() => {
    if (initialBet != null) {
      return Math.min(Math.max(initialBet, minBet), maxNumber);
    }
    return Math.floor(maxNumber / 2);
  });
  const [showPostWarning, setShowPostWarning] = useState(false);
  const [isEditingBet, setIsEditingBet] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue(Number(e.target.value));
      setShowPostWarning(false);
    },
    []
  );

  const handleWholePot = useCallback(() => {
    setValue(maxNumber);
    setShowPostWarning(true);
  }, [maxNumber]);

  const handlePlaceBet = useCallback(() => {
    if (value <= 0) return;
    onPlaceBet(BigInt(value));
  }, [value, onPlaceBet]);

  const maxDisplay = maxNumber / CREDIT_UNIT;

  const clampAndSetBet = useCallback(
    (raw: string) => {
      const parsed = parseFloat(raw);
      if (isNaN(parsed) || parsed < MIN_BET_DISPLAY) {
        setValue(Math.max(minBet, Math.round(MIN_BET_DISPLAY * CREDIT_UNIT)));
      } else if (parsed > maxDisplay) {
        setValue(maxNumber);
        setShowPostWarning(true);
      } else {
        // Snap to 0.1 credit increments
        const snapped = Math.round(parsed * 10) / 10;
        setValue(Math.round(snapped * CREDIT_UNIT));
        setShowPostWarning(false);
      }
      setIsEditingBet(false);
    },
    [maxDisplay, maxNumber, minBet]
  );

  const startEditing = useCallback(() => {
    if (disabled || betting) return;
    setInputValue((value / CREDIT_UNIT).toFixed(1));
    setIsEditingBet(true);
    // Focus after React renders the input
    requestAnimationFrame(() => inputRef.current?.select());
  }, [value, disabled, betting]);

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        clampAndSetBet(inputValue);
      } else if (e.key === "Escape") {
        setIsEditingBet(false);
      }
    },
    [inputValue, clampAndSetBet]
  );

  const handleInputBlur = useCallback(() => {
    clampAndSetBet(inputValue);
  }, [inputValue, clampAndSetBet]);

  const percentage =
    maxNumber > minBet
      ? ((value - minBet) / (maxNumber - minBet)) * 100
      : 0;

  return (
    <div className="space-y-3">
      {/* Slider */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-sm text-text-muted">
          <span>Bet Amount</span>
          {isEditingBet ? (
            <div className="flex items-center gap-1">
              <input
                ref={inputRef}
                type="number"
                step="0.1"
                min={MIN_BET_DISPLAY}
                max={maxDisplay}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleInputKeyDown}
                onBlur={handleInputBlur}
                className="w-24 rounded border border-gold-primary bg-bg-surface px-2 py-0.5 text-right font-mono text-lg font-bold text-gold-primary outline-none focus-visible:ring-2 focus-visible:ring-gold-primary"
              />
              <span className="font-mono text-lg font-bold text-gold-primary">credits</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={startEditing}
              disabled={disabled || betting}
              className="cursor-text font-mono text-lg font-bold text-gold-primary underline decoration-gold-primary/30 decoration-dashed underline-offset-4 transition-colors hover:decoration-gold-primary disabled:cursor-default disabled:no-underline"
              title="Click to type a custom amount"
            >
              {formatCredits(value)} credits
            </button>
          )}
        </div>
        <input
          type="range"
          min={minBet}
          max={maxNumber}
          step={STEP_UNITS}
          value={value}
          onChange={handleSliderChange}
          disabled={disabled || betting}
          aria-label="Bet amount"
          aria-valuemin={minBet}
          aria-valuemax={maxNumber}
          aria-valuenow={value}
          aria-valuetext={`${formatCredits(value)} credits`}
          className="bet-slider w-full"
          style={{ "--slider-progress": `${percentage}%` } as React.CSSProperties}
        />
        <div className="flex justify-between text-[10px] text-text-muted">
          <span>{MIN_BET_DISPLAY} credits</span>
          <span>{formatCredits(maxNumber)} credits</span>
        </div>
      </div>

      {/* Post warning */}
      {showPostWarning && (
        <div className="rounded-lg border border-red-primary/30 bg-red-primary/10 px-3 py-2 text-xs text-red-light">
          Betting the whole pot! If you hit the post (third card matches
          either boundary card), you pay <strong>2x your bet</strong> into the pot.
        </div>
      )}

      {/* Buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {isPair ? (
          <>
            <button
              onClick={() => { if (value > 0) onPlaceBet(BigInt(value), "up"); }}
              disabled={disabled || betting || value <= 0}
              className="min-w-0 flex-1 basis-[calc(50%-0.25rem)] rounded-lg border border-green-win bg-green-win/15 py-2.5 text-sm font-bold text-green-win transition-colors hover:bg-green-win/25 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-green-win focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
            >
              {betting ? "Placing..." : "Up \u2191"}
            </button>
            <button
              onClick={() => { if (value > 0) onPlaceBet(BigInt(value), "down"); }}
              disabled={disabled || betting || value <= 0}
              className="min-w-0 flex-1 basis-[calc(50%-0.25rem)] rounded-lg border border-red-primary bg-red-primary/15 py-2.5 text-sm font-bold text-red-light transition-colors hover:bg-red-primary/25 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-red-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
            >
              {betting ? "Placing..." : "Down \u2193"}
            </button>
          </>
        ) : (
          <button
            onClick={handlePlaceBet}
            disabled={disabled || betting || value <= 0}
            className="min-w-0 flex-1 rounded-lg bg-gold-primary py-2.5 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
          >
            {betting ? "Placing Bet..." : "Place Bet"}
          </button>
        )}
        <button
          onClick={onSkip}
          disabled={disabled || betting}
          className="rounded-lg border border-text-muted px-3 py-2.5 text-sm font-bold text-text-muted transition-colors hover:bg-text-muted/10 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:px-4"
          title="Skip this round — pay 0.1 credits penalty"
        >
          Skip (0.1 credits)
        </button>
        <button
          onClick={handleWholePot}
          disabled={disabled || betting || cantAffordPot}
          title={cantAffordPot ? "Not enough credits to cover 2x post penalty on whole pot" : undefined}
          className="rounded-lg border border-red-primary px-3 py-2.5 text-sm font-bold text-red-light transition-colors hover:bg-red-primary/10 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:px-4"
        >
          Whole Pot!
        </button>
      </div>

      {/* Insufficient credits warning */}
      {cantAffordPot && (
        <div className="rounded-lg border border-gold-primary/30 bg-gold-primary/10 px-3 py-2 text-xs text-gold-primary">
          Max bet capped at {formatCredits(maxNumber)} credits — you need enough credits to cover the 2x post penalty.
        </div>
      )}

      {/* Fee breakdown — collapsible */}
      {(() => {
        const betDisplay = formatCredits(value);
        const depositDisplay = formatCredits(value * 2);
        return (
          <details className="group rounded-lg border border-border/50 bg-bg-surface text-xs text-text-muted">
            <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 font-semibold text-text-primary text-[11px] uppercase tracking-wide select-none [&::-webkit-details-marker]:hidden">
              Cost breakdown
              <svg
                className="h-4 w-4 shrink-0 text-text-muted transition-transform group-open:rotate-180"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                  clipRule="evenodd"
                />
              </svg>
            </summary>
            <div className="space-y-1.5 border-t border-border/50 px-3 py-2.5">
              <div className="flex justify-between">
                <span>Pre-deposit held in escrow</span>
                <span className="font-mono text-text-primary">{depositDisplay} credits</span>
              </div>
              <p className="text-[10px] leading-tight">
                2x your bet is held in escrow until the card is drawn. Your net result:
              </p>
              <div className="grid grid-cols-[auto_1fr_auto] gap-x-2 gap-y-0.5 text-[10px]">
                <span className="text-green-win">Win</span>
                <span>{isPair ? "Correct guess (Up/Down)" : "3rd card lands between"}</span>
                <span className="font-mono text-green-win">+{betDisplay} credits</span>
                <span className="text-red-light">Loss</span>
                <span>{isPair ? "Wrong guess" : "3rd card lands outside"}</span>
                <span className="font-mono text-red-light">-{betDisplay} credits</span>
                <span className="text-red-light">{isPair ? "Match" : "Post"}</span>
                <span>{isPair ? "3rd card matches pair value" : "3rd card matches boundary"}</span>
                <span className="font-mono text-red-light">-{depositDisplay} credits</span>
              </div>
              <div className="border-t border-border/50 pt-1.5 flex justify-between">
                <span>Skip penalty (instead of betting)</span>
                <span className="font-mono text-text-primary">0.1 credits</span>
              </div>
            </div>
          </details>
        );
      })()}
    </div>
  );
}
