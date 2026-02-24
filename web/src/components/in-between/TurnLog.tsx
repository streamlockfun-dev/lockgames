"use client";

import { TurnLogEntry } from "@/idl/in_between";
import { RANK_NAMES } from "@/lib/cardUtils";
import { truncatePubkey } from "@/lib/solana";
import { formatGameTokens } from "@/lib/solana";

interface TurnLogProps {
  entries: TurnLogEntry[];
}

export function TurnLog({ entries }: TurnLogProps) {
  if (entries.length === 0) {
    return (
      <p className="text-center text-xs text-text-muted">No turns yet</p>
    );
  }

  return (
    <div className="space-y-1.5">
      {entries.map((entry, i) => {
        const c1 = RANK_NAMES[entry.cardOne] ?? "?";
        const c2 = RANK_NAMES[entry.cardTwo] ?? "?";
        const c3 = RANK_NAMES[entry.cardThree] ?? "?";
        const lower = Math.min(entry.cardOne, entry.cardTwo);
        const upper = Math.max(entry.cardOne, entry.cardTwo);

        let outcomeLabel: string;
        let outcomeColor: string;
        switch (entry.outcome) {
          case "win":
            outcomeLabel = `Won ${formatGameTokens(Number(entry.betAmount))} $GAME`;
            outcomeColor = "text-green-win";
            break;
          case "post":
            outcomeLabel = `Post! Lost ${formatGameTokens(Number(entry.betAmount) * 2)} $GAME`;
            outcomeColor = "text-red-light";
            break;
          case "loss":
            outcomeLabel = `Lost ${formatGameTokens(Number(entry.betAmount))} $GAME`;
            outcomeColor = "text-red-light";
            break;
          default:
            outcomeLabel = "Pending";
            outcomeColor = "text-text-muted";
        }

        return (
          <div
            key={i}
            className="flex flex-col gap-1 rounded border border-border/50 bg-bg-dark/50 px-3 py-1.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="shrink-0 text-text-muted">
                {truncatePubkey(entry.player.toBase58())}
              </span>
              <span className="truncate font-mono text-text-primary">
                [{RANK_NAMES[lower]}] — <strong>{c3}</strong> — [{RANK_NAMES[upper]}]
              </span>
            </div>
            <span className={`shrink-0 font-medium ${outcomeColor}`}>
              {outcomeLabel}
            </span>
          </div>
        );
      })}
    </div>
  );
}
