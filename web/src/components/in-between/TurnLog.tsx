"use client";

import { TurnLogEntry } from "@/idl/in_between";
import { RANK_NAMES } from "@/lib/cardUtils";
import { truncatePubkey } from "@/lib/solana";
import { lamportsToSol } from "@/lib/solana";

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
            outcomeLabel = `Won ${lamportsToSol(Number(entry.betAmount))} SOL`;
            outcomeColor = "text-green-win";
            break;
          case "post":
            outcomeLabel = `Post! Lost ${lamportsToSol(Number(entry.betAmount) * 2)} SOL`;
            outcomeColor = "text-red-light";
            break;
          case "loss":
            outcomeLabel = `Lost ${lamportsToSol(Number(entry.betAmount))} SOL`;
            outcomeColor = "text-red-light";
            break;
          default:
            outcomeLabel = "Pending";
            outcomeColor = "text-text-muted";
        }

        return (
          <div
            key={i}
            className="flex items-center justify-between rounded border border-border/50 bg-bg-dark/50 px-3 py-1.5 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="text-text-muted">
                {truncatePubkey(entry.player.toBase58())}
              </span>
              <span className="font-mono text-text-primary">
                [{RANK_NAMES[lower]}] — <strong>{c3}</strong> — [{RANK_NAMES[upper]}]
              </span>
            </div>
            <span className={`font-medium ${outcomeColor}`}>
              {outcomeLabel}
            </span>
          </div>
        );
      })}
    </div>
  );
}
