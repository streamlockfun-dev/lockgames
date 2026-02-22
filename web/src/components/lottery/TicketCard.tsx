"use client";

import { Ticket } from "@/idl/lottery";
import { countMatches, getLotteryPrizeGroup } from "@/lib/cardUtils";
import { lamportsToSol } from "@/lib/solana";

interface TicketCardProps {
  ticket: Ticket;
  winningNumbers?: number[] | null; // 7 numbers if draw complete
  onClaim?: () => void;
  claiming?: boolean;
  showDrawId?: boolean;
  prizePoolLamports?: number;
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

/** Pool-based prize shares for groups 1–4 */
const POOL_SHARES: Record<number, number> = {
  1: 0.38,
  2: 0.08,
  3: 0.055,
  4: 0.03,
};

/** Fixed prize amounts (lamports) for groups 5–7 */
const FIXED_PRIZES: Record<number, number> = {
  5: 10_000_000,
  6: 5_000_000,
  7: 3_000_000,
};

function formatPrize(group: number, poolLamports?: number): string | null {
  if (group <= 0) return null;
  if (group >= 5) return `${lamportsToSol(FIXED_PRIZES[group])} SOL`;
  if (poolLamports) {
    const amount = Math.floor(poolLamports * POOL_SHARES[group]);
    return `~${lamportsToSol(amount)} SOL`;
  }
  return `${(POOL_SHARES[group] * 100).toFixed(1)}% of pool`;
}

export function TicketCard({
  ticket,
  winningNumbers,
  onClaim,
  claiming,
  showDrawId,
  prizePoolLamports,
}: TicketCardProps) {
  const hasResults = winningNumbers && winningNumbers.length === 7;
  const mainWinning = hasResults ? winningNumbers.slice(0, 6) : [];
  const bonus = hasResults ? winningNumbers[6] : 0;

  const { mainMatches, bonusMatch } = hasResults
    ? countMatches(ticket.numbers, mainWinning, bonus)
    : { mainMatches: 0, bonusMatch: false };

  const prizeGroup = hasResults ? getLotteryPrizeGroup(mainMatches, bonusMatch) : 0;
  const isWinner = prizeGroup > 0;
  const prizeAmount = isWinner ? formatPrize(prizeGroup, prizePoolLamports) : null;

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
      {/* Header row: Draw ID + Status badge (archived tickets) */}
      {showDrawId && (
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
      )}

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
              {prizeAmount && (
                <span className="text-[10px] font-medium text-gold-primary/70">
                  {prizeAmount}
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
