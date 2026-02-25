"use client";

import { PublicKey } from "@solana/web3.js";
import { truncatePubkey } from "@/lib/solana";
import { LOCK_TOKEN_DECIMALS } from "@/constants";
import { PlayerAction, type PlayerHand } from "@/idl/baccarat";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;

interface PlayerSeatsProps {
  players: PublicKey[];
  currentPlayer?: PublicKey | null;
  playerHands?: PlayerHand[];
  decisionIndex?: number;
  balances?: bigint[];
}

const ACTION_LABELS: Record<PlayerAction, { text: string; color: string }> = {
  [PlayerAction.Waiting]: { text: "Deciding...", color: "text-gold-primary" },
  [PlayerAction.Draw]: { text: "Drew", color: "text-blue-400" },
  [PlayerAction.Stand]: { text: "Standing", color: "text-green-win" },
};

export function PlayerSeats({
  players,
  currentPlayer,
  playerHands = [],
  decisionIndex,
  balances = [],
}: PlayerSeatsProps) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {players.map((player, i) => {
        const isMe = currentPlayer?.equals(player);
        const isDeciding = decisionIndex === i;
        const hand = playerHands[i];
        const actionInfo = hand ? ACTION_LABELS[hand.action] : null;
        const balance = balances[i];

        return (
          <div
            key={`${player.toBase58()}-${i}`}
            className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-[border-color,background-color,box-shadow] ${
              isDeciding
                ? "border-2 border-gold-primary bg-gold-primary/10 shadow-md"
                : "border border-border bg-bg-surface"
            }`}
          >
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                isDeciding
                  ? "bg-gold-primary text-bg-dark"
                  : "bg-bg-card text-text-muted"
              }`}
            >
              P{i + 1}
            </div>

            <div className="flex flex-col">
              <span
                className={`font-mono text-xs ${
                  isDeciding ? "text-gold-primary" : "text-text-primary"
                }`}
              >
                {truncatePubkey(player.toBase58())}
              </span>
              {isMe && (
                <span className="text-[10px] text-gold-light">You</span>
              )}
              {balance !== undefined && (
                <span className={`text-[10px] font-mono ${Number(balance) >= 0 ? "text-green-win" : "text-red-light"}`}>
                  {Number(balance) >= 0 ? "+" : ""}{(Number(balance) / CREDIT_UNIT).toFixed(2)}
                </span>
              )}
              {actionInfo && hand?.action !== PlayerAction.Waiting && (
                <span className={`text-[10px] font-medium ${actionInfo.color}`}>
                  {actionInfo.text}
                </span>
              )}
            </div>

            {isDeciding && (
              <span className="ml-1 h-2 w-2 animate-pulse rounded-full bg-gold-primary" />
            )}
          </div>
        );
      })}
    </div>
  );
}
