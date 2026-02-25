"use client";

import { DrawState, DrawPhase } from "@/hooks/useLottery";
import { formatCredits, getSolscanTxUrl } from "@/lib/solana";
import { CLUSTER } from "@/constants";

interface DrawHistoryProps {
  draws: DrawState[];
}

export function DrawHistory({ draws }: DrawHistoryProps) {
  if (draws.length === 0) {
    return (
      <p className="text-center text-sm text-text-muted">
        No previous draws yet
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-text-muted">
            <th className="py-2 pr-4 font-medium">Draw</th>
            <th className="py-2 pr-4 font-medium">Winning Numbers</th>
            <th className="py-2 pr-4 font-medium">Bonus</th>
            <th className="py-2 pr-4 font-medium text-right">Prize Pool</th>
            <th className="py-2 pr-4 font-medium text-right">VRF</th>
            <th className="py-2 font-medium text-right">Status</th>
          </tr>
        </thead>
        <tbody>
          {draws.map((draw) => {
            const main = draw.winningNumbers?.slice(0, 6) ?? [];
            const bonus = draw.winningNumbers?.[6];

            return (
              <tr
                key={draw.drawId.toString()}
                className="border-b border-border/50"
              >
                <td className="py-2.5 pr-4 font-mono text-text-primary">
                  #{draw.drawId.toString()}
                </td>
                <td className="py-2.5 pr-4">
                  <div className="flex gap-1">
                    {main.map((n, i) => (
                      <span
                        key={i}
                        className="inline-flex h-6 w-6 items-center justify-center rounded bg-red-primary text-xs font-bold text-white"
                      >
                        {n}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="py-2.5 pr-4">
                  {bonus != null && (
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-gold-primary text-xs font-bold text-bg-dark">
                      {bonus}
                    </span>
                  )}
                </td>
                <td className="py-2.5 pr-4 text-right font-mono text-gold-primary">
                  {formatCredits(Number(draw.prizePool))} credits
                </td>
                <td className="py-2.5 pr-4 text-right">
                  <VrfBadge vrfTxSig={draw.vrfTxSig} hasNumbers={!!draw.winningNumbers} />
                </td>
                <td className="py-2.5 text-right">
                  <StatusBadge phase={draw.state} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function VrfBadge({ vrfTxSig, hasNumbers }: { vrfTxSig: string | null; hasNumbers: boolean }) {
  if (vrfTxSig) {
    return (
      <a
        href={getSolscanTxUrl(vrfTxSig, CLUSTER)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 rounded-full bg-green-win/15 px-2 py-0.5 text-[11px] font-medium text-green-win transition-colors hover:bg-green-win/25"
        title="Verified on-chain via MagicBlock VRF — click to view tx"
      >
        <svg className="h-3 w-3" viewBox="0 0 16 16" fill="none">
          <path d="M13.5 4.5L6.5 11.5L2.5 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        VRF
      </a>
    );
  }

  if (hasNumbers) {
    return (
      <span className="inline-flex rounded-full bg-bg-surface px-2 py-0.5 text-[11px] font-medium text-text-muted">
        RNG
      </span>
    );
  }

  return <span className="text-[11px] text-text-muted">—</span>;
}

function StatusBadge({ phase }: { phase: DrawPhase }) {
  const styles: Record<DrawPhase, string> = {
    [DrawPhase.Open]: "bg-green-win/20 text-green-win",
    [DrawPhase.Drawing]: "bg-gold-primary/20 text-gold-primary",
    [DrawPhase.Claiming]: "bg-red-primary/20 text-red-light",
    [DrawPhase.Closed]: "bg-bg-surface text-text-muted",
  };

  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${styles[phase]}`}
    >
      {phase}
    </span>
  );
}
