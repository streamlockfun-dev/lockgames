"use client";

import { Ticket } from "@/idl/lottery";
import { countMatches, getLotteryPrizeGroup } from "@/lib/cardUtils";

interface TicketCardProps {
  ticket: Ticket;
  winningNumbers?: number[] | null; // 7 numbers if draw complete
  onClaim?: () => void;
  claiming?: boolean;
}

const PRIZE_LABELS: Record<number, string> = {
  1: "Jackpot!",
  2: "Group 2",
  3: "Group 3",
  4: "Group 4",
  5: "Group 5",
  6: "Group 6",
  7: "Group 7",
};

export function TicketCard({
  ticket,
  winningNumbers,
  onClaim,
  claiming,
}: TicketCardProps) {
  const hasResults = winningNumbers && winningNumbers.length === 7;
  const mainWinning = hasResults ? winningNumbers.slice(0, 6) : [];
  const bonus = hasResults ? winningNumbers[6] : 0;

  const { mainMatches, bonusMatch } = hasResults
    ? countMatches(ticket.numbers, mainWinning, bonus)
    : { mainMatches: 0, bonusMatch: false };

  const prizeGroup = hasResults ? getLotteryPrizeGroup(mainMatches, bonusMatch) : 0;
  const isWinner = prizeGroup > 0;

  return (
    <div
      className={`rounded-lg border p-3 transition-[border-color,background-color] ${
        isWinner
          ? "border-gold-primary bg-gold-primary/10 win-glow"
          : "border-border bg-bg-surface"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {ticket.numbers.map((num, i) => {
            const isMatch = mainWinning.includes(num);
            return (
              <span
                key={i}
                className={`flex h-8 w-8 items-center justify-center rounded text-sm font-bold ${
                  isMatch
                    ? "bg-red-primary text-white"
                    : "bg-bg-card text-text-primary"
                }`}
              >
                {String(num).padStart(2, "0")}
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {hasResults && (
            <span
              className={`text-xs font-medium ${
                isWinner ? "text-gold-primary" : "text-text-muted"
              }`}
            >
              {isWinner
                ? PRIZE_LABELS[prizeGroup]
                : `${mainMatches} match${mainMatches !== 1 ? "es" : ""}`}
            </span>
          )}

          {isWinner && !ticket.claimed && onClaim && (
            <button
              onClick={onClaim}
              disabled={claiming}
              className="rounded-lg bg-gold-primary px-3 py-1.5 text-xs font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50"
            >
              {claiming ? "Claiming..." : "Claim"}
            </button>
          )}

          {ticket.claimed && (
            <span className="text-xs text-green-win">Claimed</span>
          )}
        </div>
      </div>
    </div>
  );
}
