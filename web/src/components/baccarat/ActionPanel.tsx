"use client";

import { useState } from "react";
import { LOCK_TOKEN_DECIMALS } from "@/constants";
import { PlayerAction, RoundPhase, type PlayerHand } from "@/idl/baccarat";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;

interface ActionPanelProps {
  hand: PlayerHand;
  isMyTurn: boolean;
  phase: RoundPhase;
  pot: bigint;
  onDraw: () => void;
  onStand: () => void;
  onPlaceBet: (amount: bigint) => void;
  disabled?: boolean;
}

export function ActionPanel({
  hand,
  isMyTurn,
  phase,
  pot,
  onDraw,
  onStand,
  onPlaceBet,
  disabled = false,
}: ActionPanelProps) {
  const [betInput, setBetInput] = useState("1");

  const score = hand.score;
  const hasDecided = hand.action !== PlayerAction.Waiting;
  const hasNatural = hand.cards.length >= 2 && score >= 8;

  // Betting phase
  if (phase === RoundPhase.Betting) {
    const hasBet = hand.betAmount > BigInt(0);

    if (hasBet) {
      return (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-gold-primary">Your Bet</h3>
          <div className="text-center">
            <span className="inline-flex items-center gap-2 rounded-lg bg-bg-surface px-4 py-2 text-sm font-semibold text-text-primary">
              <span className="font-mono text-lg text-gold-primary">
                {(Number(hand.betAmount) / CREDIT_UNIT).toFixed(2)}
              </span>
              <span className="text-text-muted">credits</span>
            </span>
          </div>
          <p className="text-center text-xs text-text-muted animate-pulse">
            Waiting for all players to bet...
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-gold-primary">Place Your Bet</h3>

        <div>
          <label htmlFor="bet-amount" className="mb-1 block text-sm text-text-muted">
            Bet Amount (credits)
          </label>
          <input
            id="bet-amount"
            type="number"
            step="0.1"
            min={0.01}
            value={betInput}
            onChange={(e) => setBetInput(e.target.value)}
            className="w-full rounded-lg border border-border bg-bg-surface px-3 py-2 text-text-primary outline-none focus:border-gold-primary"
          />
          <p className="mt-1 text-xs text-text-muted">
            Pot: {(Number(pot) / CREDIT_UNIT).toFixed(2)} credits
          </p>
        </div>

        <button
          onClick={() => {
            const credits = parseFloat(betInput);
            if (isNaN(credits) || credits <= 0) return;
            onPlaceBet(BigInt(Math.floor(credits * CREDIT_UNIT)));
          }}
          disabled={disabled}
          className="w-full rounded-lg bg-gold-primary py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50"
        >
          Place Bet
        </button>
      </div>
    );
  }

  // Already decided
  if (hasDecided) {
    return (
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-gold-primary">Your Decision</h3>
        <div className="text-center">
          <span className="inline-flex items-center gap-2 rounded-lg bg-bg-surface px-4 py-2 text-sm font-semibold text-text-primary">
            Score: <span className="font-mono text-lg text-gold-primary">{score}</span>
            <span className="text-text-muted">—</span>
            <span className={hand.action === PlayerAction.Draw ? "text-blue-400" : "text-green-win"}>
              {hand.action === PlayerAction.Draw ? "Drew a card" : "Standing"}
            </span>
          </span>
        </div>
        <p className="text-center text-xs text-text-muted animate-pulse">
          Waiting for dealer...
        </p>
      </div>
    );
  }

  // Natural
  if (hasNatural) {
    return (
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-gold-primary">Your Hand</h3>
        <div className="text-center">
          <span className="inline-block rounded-lg bg-gold-primary/20 px-4 py-2 text-lg font-bold text-gold-primary natural-glow">
            Natural {score}!
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-gold-primary">
        {isMyTurn ? "Your Turn — Draw or Stand?" : "Your Hand"}
      </h3>

      <div className="text-center">
        <span className="inline-flex items-center gap-2 rounded-lg bg-bg-surface px-4 py-2 text-sm font-semibold text-text-primary">
          Score: <span className="font-mono text-xl text-gold-primary">{score}</span>
        </span>
      </div>

      {isMyTurn && (
        <div className="flex items-center gap-3">
          <button
            onClick={onDraw}
            disabled={disabled}
            className="flex-1 rounded-lg border-2 border-blue-400 bg-blue-400/15 py-3 text-sm font-bold text-blue-400 transition-colors hover:bg-blue-400/25 disabled:opacity-50"
          >
            Draw
          </button>
          <button
            onClick={onStand}
            disabled={disabled}
            className="flex-1 rounded-lg border-2 border-green-win bg-green-win/15 py-3 text-sm font-bold text-green-win transition-colors hover:bg-green-win/25 disabled:opacity-50"
          >
            Stand
          </button>
        </div>
      )}

      {!isMyTurn && (
        <p className="text-center text-xs text-text-muted">
          Waiting for your turn to decide...
        </p>
      )}

      <p className="text-center text-[10px] text-text-muted">
        Draw adds a 3rd card. Hand value = sum of card values mod 10. Closest to 9 wins.
      </p>
    </div>
  );
}
