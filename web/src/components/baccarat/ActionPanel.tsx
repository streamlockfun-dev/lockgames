"use client";

import { baccaratHandScore } from "@/lib/cardUtils";
import { PlayerAction, type PlayerHand } from "@/idl/baccarat";

interface ActionPanelProps {
  hand: PlayerHand;
  isMyTurn: boolean;
  onDraw: () => void;
  onStand: () => void;
  disabled?: boolean;
}

export function ActionPanel({
  hand,
  isMyTurn,
  onDraw,
  onStand,
  disabled = false,
}: ActionPanelProps) {
  const score = hand.score;
  const hasDecided = hand.action !== PlayerAction.Waiting;
  const hasNatural = hand.cards.length >= 2 && score >= 8;

  // Already decided — read-only summary
  if (hasDecided) {
    return (
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-gold-primary">
          Your Decision
        </h3>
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

  // Natural — auto-stand, no decision needed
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

      {/* Score display */}
      <div className="text-center">
        <span className="inline-flex items-center gap-2 rounded-lg bg-bg-surface px-4 py-2 text-sm font-semibold text-text-primary">
          Score: <span className="font-mono text-xl text-gold-primary">{score}</span>
        </span>
      </div>

      {/* Action buttons */}
      {isMyTurn && (
        <div className="flex items-center gap-3">
          <button
            onClick={onDraw}
            disabled={disabled}
            className="flex-1 rounded-lg border-2 border-blue-400 bg-blue-400/15 py-3 text-sm font-bold text-blue-400 transition-colors hover:bg-blue-400/25 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
          >
            Draw
          </button>
          <button
            onClick={onStand}
            disabled={disabled}
            className="flex-1 rounded-lg border-2 border-green-win bg-green-win/15 py-3 text-sm font-bold text-green-win transition-colors hover:bg-green-win/25 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-green-win focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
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

      {/* Hint */}
      <p className="text-center text-[10px] text-text-muted">
        Draw adds a 3rd card. Hand value = sum of card values mod 10. Closest to 9 wins.
      </p>
    </div>
  );
}
