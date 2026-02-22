"use client";

import { PublicKey } from "@solana/web3.js";
import { truncatePubkey } from "@/lib/solana";

interface PlayerSeatsProps {
  players: PublicKey[];
  currentTurnIndex: number;
  currentPlayer?: PublicKey | null;
}

export function PlayerSeats({
  players,
  currentTurnIndex,
  currentPlayer,
}: PlayerSeatsProps) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {players.map((player, i) => {
        const isCurrent = i === currentTurnIndex;
        const isMe = currentPlayer?.equals(player);

        return (
          <div
            key={player.toBase58()}
            className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-[border-color,background-color,box-shadow] ${
              isCurrent
                ? "border-2 border-gold-primary bg-gold-primary/10 shadow-md"
                : "border border-border bg-bg-surface"
            }`}
          >
            {/* Player avatar circle */}
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                isCurrent
                  ? "bg-gold-primary text-bg-dark"
                  : "bg-bg-card text-text-muted"
              }`}
            >
              P{i + 1}
            </div>

            <div className="flex flex-col">
              <span
                className={`font-mono text-xs ${
                  isCurrent ? "text-gold-primary" : "text-text-primary"
                }`}
              >
                {truncatePubkey(player.toBase58())}
              </span>
              {isMe && (
                <span className="text-[10px] text-gold-light">You</span>
              )}
            </div>

            {isCurrent && (
              <span className="ml-1 h-2 w-2 animate-pulse rounded-full bg-gold-primary" />
            )}
          </div>
        );
      })}
    </div>
  );
}
