"use client";

import { LOCK_TOKEN_DECIMALS } from "@/constants";
import { RoundOutcome, type RoundLogEntry } from "@/idl/baccarat";
import { truncatePubkey } from "@/lib/solana";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;

interface RoundHistoryProps {
  entries: RoundLogEntry[];
}

const OUTCOME_COLORS: Record<RoundOutcome, string> = {
  [RoundOutcome.Win]: "text-green-win",
  [RoundOutcome.Lose]: "text-red-light",
  [RoundOutcome.Tie]: "text-gold-primary",
};

export function RoundHistory({ entries }: RoundHistoryProps) {
  if (entries.length === 0) return null;

  return (
    <div className="space-y-1">
      {entries.map((entry, i) => (
        <div
          key={`log-${entry.roundNumber}-${i}`}
          className="rounded-lg bg-bg-surface px-3 py-2 text-xs"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="font-mono font-semibold text-text-primary">
              Round {entry.roundNumber}
            </span>
            <span className="text-red-light font-mono">
              Dealer: {entry.dealerScore}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-0.5">
            {entry.playerResults.map((pr, j) => (
              <span key={j} className="flex items-center gap-1.5">
                <span className="text-text-muted">
                  {truncatePubkey(pr.player.toBase58())}
                </span>
                <span className="font-mono text-text-primary">{pr.score}</span>
                <span className={`font-semibold ${OUTCOME_COLORS[pr.outcome]}`}>
                  {pr.outcome}
                </span>
                <span className="font-mono text-text-muted">
                  ({(Number(pr.betAmount) / CREDIT_UNIT).toFixed(2)})
                </span>
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
