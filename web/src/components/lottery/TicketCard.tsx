"use client";

import { Ticket } from "@/hooks/useLottery";
import { countMatches, getLotteryPrizeGroup } from "@/lib/cardUtils";

interface TicketCardProps {
  ticket: Ticket;
  winningNumbers?: number[] | null; // 7 numbers if draw complete
  /** When true, treat draw as resolved and show result from ticket.matches/prizeAmount even without winningNumbers */
  drawResolved?: boolean;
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
  drawResolved = false,
  onClaim,
  claiming,
}: TicketCardProps) {
  const hasWinningNumbers = winningNumbers && winningNumbers.length === 7;
  const mainWinning = hasWinningNumbers ? winningNumbers.slice(0, 6) : [];
  const bonus = hasWinningNumbers ? winningNumbers[6] : 0;

  // Use winning numbers for match highlighting; fall back to DB data for results
  const { mainMatches, bonusMatch } = hasWinningNumbers
    ? countMatches(ticket.numbers, mainWinning, bonus)
    : { mainMatches: ticket.matches, bonusMatch: ticket.bonusMatch };

  // Draw is resolved if we have winning numbers, or ticket has match/prize data, or draw is known resolved (e.g. archived)
  const hasResults =
    hasWinningNumbers ||
    ticket.matches > 0 ||
    ticket.prizeAmount > 0 ||
    drawResolved;

  const prizeGroup = hasResults ? getLotteryPrizeGroup(mainMatches, bonusMatch) : 0;
  const isWinner = ticket.prizeAmount > 0 || prizeGroup > 0;

  // Prize amounts in DB are stored in display units — show directly, no division
  const prizeDisplay = ticket.prizeAmount > 0
    ? `${ticket.prizeAmount.toFixed(ticket.prizeAmount % 1 === 0 ? 0 : 2)} credits`
    : null;

  return (
    <div
      className={`rounded-lg border p-3 transition-[border-color,background-color] ${
        isWinner
          ? "border-gold-primary bg-gold-primary/10 win-glow"
          : hasResults && !isWinner
            ? "border-border/50 bg-bg-surface/40"
            : "border-border bg-bg-surface"
      }`}
    >
      {/* Header row: Draw number + Status badge when results available */}
      <div className="mb-2 flex items-center justify-between">
        <p className="font-mono text-xs text-text-muted">
          Draw #{ticket.drawId.toString()}
        </p>
        {hasResults && (
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              isWinner
                ? "bg-gold-primary/20 text-gold-primary"
                : "bg-white/5 text-text-muted"
            }`}
          >
            {isWinner ? "Won" : "No Prize"}
          </span>
        )}
      </div>

      {/* Numbers + Prize info */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 sm:gap-1.5">
          {ticket.numbers.map((num, i) => {
            const isMatch = mainWinning.includes(num);
            return (
              <span
                key={i}
                className={`flex h-6 w-6 items-center justify-center rounded text-[10px] font-bold sm:h-8 sm:w-8 sm:text-sm ${
                  isMatch
                    ? "bg-red-primary text-white"
                    : hasResults && !isWinner
                      ? "bg-bg-card/50 text-text-muted"
                      : "bg-bg-card text-text-primary"
                }`}
              >
                {String(num).padStart(2, "0")}
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {/* Winner: group label + prize amount */}
          {isWinner && (
            <div className="flex flex-col items-end">
              <span className="text-xs font-bold text-gold-primary">
                {PRIZE_LABELS[prizeGroup]}
              </span>
              {prizeDisplay && (
                <span className="text-[10px] font-medium text-gold-primary/70">
                  {prizeDisplay}
                </span>
              )}
            </div>
          )}

          {/* Non-winner with results: match count */}
          {hasResults && !isWinner && (
            <span className="text-xs text-text-muted">
              {mainMatches} match{mainMatches !== 1 ? "es" : ""}
            </span>
          )}

          {/* Claim button */}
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
            <span className="text-xs font-medium text-green-win">
              Claimed
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
