"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletButton } from "@/components/shared/WalletButton";
import { CountdownTimer } from "@/components/shared/CountdownTimer";
import { PotDisplay } from "@/components/shared/PotDisplay";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { RulesModal } from "@/components/shared/RulesModal";
import { NumberGrid } from "@/components/lottery/NumberGrid";
import { BuyMultipleModal } from "@/components/lottery/BuyMultipleModal";
import { DrawReveal } from "@/components/lottery/DrawReveal";
import { TicketCard } from "@/components/lottery/TicketCard";
import { DrawHistory } from "@/components/lottery/DrawHistory";
import { useLottery, DrawPhase } from "@/hooks/useLottery";
import { useCredits } from "@/hooks/useCredits";
import {
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOTTERY_TICKET_PRICE,
} from "@/constants";
import { formatCredits, getSolscanTxUrl } from "@/lib/solana";
import { CLUSTER } from "@/constants";
import { LobbyChat } from "@/components/shared/LobbyChat";

export default function LotteryPage() {
  const { connected } = useWallet();
  const {
    currentDraw,
    previousDraw,
    previousDraws,
    myTickets,
    poolVaultBalance,
    loading,
    buying,
    triggering,
    claiming,
    buyTicket,
    buyMultipleTickets,
    triggerDraw,
    claimPrize,
    initializeDraw,
  } = useLottery();

  const { credits, loading: creditsLoading } = useCredits();
  const hasNoCredits = connected && !creditsLoading && credits !== null && credits <= 0;

  const [selected, setSelected] = useState<number[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [multiModalOpen, setMultiModalOpen] = useState(false);
  const [showReveal, setShowReveal] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  // Client-only time: null on server and first paint so server/client render the same (avoids hydration mismatch).
  const [clientNow, setClientNow] = useState<number | null>(null);

  useEffect(() => {
    setClientNow(Math.floor(Date.now() / 1000));
    const t = setInterval(() => setClientNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  // Toggle number selection
  const handleToggle = useCallback((num: number) => {
    setSelected((prev) => {
      if (prev.includes(num)) return prev.filter((n) => n !== num);
      if (prev.length >= LOTTERY_NUMBERS_COUNT) return prev;
      return [...prev, num];
    });
  }, []);

  // Quick Pick — randomly select 6 unique numbers
  const handleQuickPick = useCallback(() => {
    const nums = new Set<number>();
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    let idx = 0;
    while (nums.size < LOTTERY_NUMBERS_COUNT && idx < arr.length) {
      const n = (arr[idx] % LOTTERY_MAX_NUMBER) + 1;
      nums.add(n);
      idx++;
    }
    // Fallback if not enough unique numbers from 12 bytes
    while (nums.size < LOTTERY_NUMBERS_COUNT) {
      nums.add(Math.floor(Math.random() * LOTTERY_MAX_NUMBER) + 1);
    }
    setSelected(Array.from(nums));
  }, []);

  // Buy ticket
  const handleBuy = useCallback(async () => {
    await buyTicket(selected);
    setSelected([]);
  }, [buyTicket, selected]);

  // Can the user trigger the draw? (use clientNow so server and first client paint match)
  const canTriggerDraw = useMemo(() => {
    if (!currentDraw || currentDraw.state !== DrawPhase.Open || clientNow === null) return false;
    return clientNow >= currentDraw.drawTimestamp;
  }, [currentDraw, clientNow]);

  const isOpen = currentDraw?.state === DrawPhase.Open;
  const drawTimestampPassed =
    currentDraw &&
    clientNow !== null &&
    clientNow >= currentDraw.drawTimestamp;

  // Split tickets into current draw vs archived
  const currentDrawTickets = useMemo(
    () =>
      currentDraw
        ? myTickets.filter((t) => t.drawId === currentDraw.drawId)
        : [],
    [myTickets, currentDraw]
  );

  const archivedTickets = useMemo(
    () =>
      currentDraw
        ? myTickets.filter((t) => t.drawId !== currentDraw.drawId)
        : myTickets,
    [myTickets, currentDraw]
  );

  // Previous draws list — full history from hook
  const previousDrawsList = previousDraws;

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg-dark">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bg-dark">
      {/* Header */}
      <header className="border-b border-border bg-bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              aria-label="Back to home"
              className="text-text-muted transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:rounded"
            >
              &larr;
            </Link>
            <span className="text-2xl">{"\u{1F3B1}"}</span>
            <h1 className="font-[var(--font-space-grotesk)] text-xl font-bold text-text-primary">
              TOTO Lottery
            </h1>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={() => setRulesOpen(true)}
              className="rounded-lg border border-gold-primary/60 bg-gold-primary/10 px-2 py-1.5 text-xs font-semibold text-gold-primary transition-colors hover:bg-gold-primary/20 hover:border-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark sm:px-3 sm:text-sm"
            >
              <span className="hidden sm:inline">How to Play</span>
              <span className="sm:hidden">Rules</span>
            </button>
            <WalletButton />
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-6 space-y-6">
        {/* No Active Draw */}
        {!currentDraw && !loading && (
          <div className="rounded-xl border border-border bg-bg-card p-8 text-center">
            <p className="mb-2 text-lg font-semibold text-text-primary">
              No active draw
            </p>
            <p className="mb-6 text-sm text-text-muted">
              The lottery program is deployed but no draw has been initialized yet.
              Connect your wallet and initialize the first draw to get started.
            </p>
            {connected ? (
              <button
                onClick={initializeDraw}
                disabled={buying}
                className="rounded-lg bg-gold-primary px-6 py-3 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
              >
                {buying ? "Initializing..." : "Initialize First Draw"}
              </button>
            ) : (
              <div className="flex justify-center">
                <WalletButton />
              </div>
            )}
          </div>
        )}

        {/* Draw Info Bar */}
        {currentDraw && (
          <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-bg-card p-6 sm:flex-row sm:justify-between">
            <div className="flex items-center gap-6">
              <div>
                <p className="text-xs uppercase tracking-wider text-text-muted">
                  Draw
                </p>
                <p className="font-mono text-lg font-bold text-text-primary">
                  #{currentDraw.drawId.toString()}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wider text-text-muted">
                  {isOpen && !drawTimestampPassed
                    ? "Next draw in"
                    : isOpen && drawTimestampPassed
                      ? "Ready to draw"
                      : "Status"}
                </p>
                {isOpen && !drawTimestampPassed ? (
                  <CountdownTimer
                    targetTimestamp={currentDraw.drawTimestamp}
                    className="mt-0.5"
                  />
                ) : (
                  <p className="mt-0.5 text-sm font-medium text-gold-primary">
                    {currentDraw.state}
                  </p>
                )}
              </div>
            </div>
            <PotDisplay
              amount={poolVaultBalance > BigInt(0) ? poolVaultBalance : currentDraw.prizePool}
              label="Prize Pool"
              size="lg"
            />
          </div>
        )}

        {/* No Credits Banner */}
        {hasNoCredits && (
          <div className="rounded-xl border border-gold-primary/30 bg-gold-primary/5 p-4 text-center">
            <p className="text-sm text-text-primary">
              You need credits to buy tickets.{" "}
              <Link href="/staking" className="font-semibold text-gold-primary underline underline-offset-2 hover:text-gold-light">
                Get $LOCK from the faucet and stake to earn credits
              </Link>
            </p>
          </div>
        )}

        {/* Number Picker Section */}
        {isOpen && !drawTimestampPassed && (
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="font-[var(--font-space-grotesk)] text-base font-bold text-text-primary sm:text-lg">
                Pick {LOTTERY_NUMBERS_COUNT} numbers (1–{LOTTERY_MAX_NUMBER})
              </h2>
              <span className="text-xs text-text-muted sm:text-sm">
                {selected.length}/{LOTTERY_NUMBERS_COUNT} selected
              </span>
            </div>

            <NumberGrid
              selected={selected}
              onToggle={handleToggle}
              disabled={!connected || buying}
            />

            {/* Selected Numbers Display */}
            {selected.length > 0 && (
              <div className="mt-4 flex items-center gap-2">
                <span className="text-xs text-text-muted sm:text-sm">Selected:</span>
                <div className="flex gap-1 sm:gap-1.5">
                  {[...selected]
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <span
                        key={n}
                        className="flex h-7 w-7 items-center justify-center rounded bg-gold-primary text-xs font-bold text-bg-dark sm:h-8 sm:w-8 sm:text-sm"
                      >
                        {n}
                      </span>
                    ))}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <button
                onClick={handleQuickPick}
                disabled={!connected || buying}
                className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-text-primary transition-colors hover:border-gold-primary hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary"
              >
                Quick Pick
              </button>
              <button
                onClick={handleBuy}
                disabled={
                  !connected ||
                  buying ||
                  selected.length !== LOTTERY_NUMBERS_COUNT
                }
                className="flex-1 rounded-lg bg-gold-primary px-4 py-2.5 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 sm:flex-none focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
              >
                {buying
                  ? "Purchasing..."
                  : `Buy Ticket — ${formatCredits(LOTTERY_TICKET_PRICE)} credits`}
              </button>
              <button
                onClick={() => setMultiModalOpen(true)}
                disabled={!connected || buying}
                className="rounded-lg border border-gold-primary px-4 py-2.5 text-sm font-bold text-gold-primary transition-colors hover:bg-gold-primary hover:text-bg-dark disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
              >
                Buy Multiple
              </button>
            </div>

            {!connected && (
              <p className="mt-3 text-center text-sm text-text-muted">
                Connect your wallet to buy tickets.{" "}
                Then{" "}
                <Link href="/staking" className="text-gold-primary underline underline-offset-2 hover:text-gold-light">
                  get credits
                </Link>{" "}
                to play.
              </p>
            )}
          </div>
        )}

        {/* Trigger Draw Button (when time has passed) */}
        {canTriggerDraw && (
          <div className="rounded-xl border border-gold-primary/50 bg-gold-primary/5 p-6 text-center">
            <p className="mb-3 text-text-primary">
              Draw time has passed! Anyone can trigger the draw.
            </p>
            <button
              onClick={triggerDraw}
              disabled={triggering || !connected}
              className="rounded-lg bg-red-primary px-6 py-3 font-bold text-white transition-colors hover:bg-red-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-red-light focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
            >
              {triggering ? "Triggering Draw..." : "Trigger Draw"}
            </button>
          </div>
        )}

        {/* Drawing In Progress */}
        {currentDraw && currentDraw.state === DrawPhase.Drawing && (
          <div className="rounded-xl border border-gold-primary/50 bg-gold-primary/5 p-6 text-center">
            <p className="mb-2 text-lg font-semibold text-gold-primary animate-pulse">
              Draw #{currentDraw.drawId.toString()} in progress...
            </p>
            <p className="text-sm text-text-muted">
              Waiting for VRF to generate winning numbers. This usually takes a few seconds.
            </p>
          </div>
        )}

        {/* Draw Complete — Claiming Phase */}
        {currentDraw && currentDraw.state === DrawPhase.Claiming && (
          <div className="rounded-xl border border-green-win/40 bg-green-win/5 p-6 text-center">
            <p className="mb-2 text-lg font-semibold text-green-win">
              Draw #{currentDraw.drawId.toString()} complete — results available!
            </p>
            {currentDraw.winningNumbers && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                <span className="mr-0.5 text-xs text-text-muted sm:text-sm">Winning numbers:</span>
                {currentDraw.winningNumbers.slice(0, 6).map((n, i) => (
                  <span
                    key={i}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-red-primary text-xs font-bold text-white sm:h-10 sm:w-10 sm:text-sm"
                  >
                    {String(n).padStart(2, "0")}
                  </span>
                ))}
                <span className="mx-0.5 text-text-muted">+</span>
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gold-primary text-xs font-bold text-bg-dark sm:h-10 sm:w-10 sm:text-sm">
                  {String(currentDraw.winningNumbers[6]).padStart(2, "0")}
                </span>
              </div>
            )}
            <p className="mt-3 text-sm text-text-muted">
              Check your tickets below. Winners can claim their prizes now.
            </p>
          </div>
        )}

        {/* Last Draw Results */}
        {previousDraw && previousDraw.winningNumbers && (
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <h2 className="mb-4 font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
              Last Draw Results (Draw #{previousDraw.drawId.toString()})
            </h2>

            {showReveal ? (
              <DrawReveal
                winningNumbers={previousDraw.winningNumbers}
                onComplete={() => setShowReveal(false)}
              />
            ) : (
              <div className="flex flex-col items-center gap-3">
                <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 md:gap-3">
                  <span className="mr-0.5 text-xs text-text-muted sm:text-sm sm:mr-1">Main:</span>
                  {previousDraw.winningNumbers.slice(0, 6).map((n, i) => (
                    <span
                      key={i}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-red-primary text-xs font-bold text-white sm:h-10 sm:w-10 sm:text-sm md:h-12 md:w-12 md:text-base"
                    >
                      {String(n).padStart(2, "0")}
                    </span>
                  ))}
                  <span className="mx-0.5 text-text-muted sm:mx-1">+</span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gold-primary text-xs font-bold text-bg-dark sm:h-10 sm:w-10 sm:text-sm md:h-12 md:w-12 md:text-base">
                    {String(previousDraw.winningNumbers[6]).padStart(2, "0")}
                  </span>
                </div>
                <div className="text-sm text-text-muted">
                  Prize Pool: {formatCredits(Number(previousDraw.prizePool))} credits
                  {" · "}
                  {Number(previousDraw.ticketCount)} tickets sold
                </div>
                {/* VRF Verification Badge */}
                {previousDraw.vrfTxSig ? (
                  <a
                    href={getSolscanTxUrl(previousDraw.vrfTxSig, CLUSTER)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-green-win/40 bg-green-win/10 px-3 py-1 text-xs font-medium text-green-win transition-colors hover:bg-green-win/20"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none">
                      <path d="M13.5 4.5L6.5 11.5L2.5 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                    Verified by MagicBlock VRF
                    <span className="text-green-win/60">— View on Solscan</span>
                  </a>
                ) : previousDraw.winningNumbers ? (
                  <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-text-muted/30 bg-bg-surface px-3 py-1 text-xs font-medium text-text-muted">
                    Fallback RNG (no on-chain VRF)
                  </span>
                ) : null}
              </div>
            )}
          </div>
        )}

        {/* Your Tickets */}
        {myTickets.length > 0 && (
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
                Your Tickets
                <span className="ml-2 text-sm font-normal text-text-muted">
                  ({currentDrawTickets.length})
                </span>
              </h2>
              {archivedTickets.length > 0 && (
                <button
                  onClick={() => setShowArchived((v) => !v)}
                  className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-muted transition-colors hover:border-gold-primary hover:text-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
                >
                  {showArchived ? "Hide" : "Show"} Archived
                  <span className="rounded bg-bg-surface px-1.5 py-0.5 font-mono text-[10px]">
                    {archivedTickets.length}
                  </span>
                </button>
              )}
            </div>

            {/* Current draw tickets */}
            {currentDrawTickets.length > 0 ? (
              <div className="space-y-2">
                {currentDrawTickets.map((ticket, i) => (
                  <TicketCard
                    key={`current-${i}`}
                    ticket={ticket}
                    winningNumbers={currentDraw?.winningNumbers ?? null}
                    onClaim={() => claimPrize(ticket)}
                    claiming={claiming}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-text-muted">
                No tickets for the current draw.
              </p>
            )}

            {/* Archived tickets (past draws) */}
            {showArchived && archivedTickets.length > 0 && (
              <div className="mt-4 border-t border-border pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-text-muted">
                    Past Draws
                  </h3>
                  <span className="text-[10px] text-text-muted/60">
                    {archivedTickets.length} ticket{archivedTickets.length !== 1 ? "s" : ""}
                  </span>
                </div>
                <div className="relative max-h-[360px] overflow-y-auto overscroll-contain rounded-lg pr-1 [scrollbar-color:var(--color-text-muted)_transparent] [scrollbar-width:thin]">
                  <div className="space-y-2">
                    {archivedTickets.map((ticket, i) => {
                      const matchedDraw = previousDrawsList.find(
                        (d) => d.drawId === ticket.drawId
                      );
                      return (
                        <TicketCard
                          key={`archived-${i}`}
                          ticket={ticket}
                          winningNumbers={
                            matchedDraw?.winningNumbers ?? null
                          }
                          drawResolved
                          onClaim={() => claimPrize(ticket)}
                          claiming={claiming}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Draw History */}
        {previousDrawsList.length > 0 && (
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <h2 className="mb-4 font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
              Draw History
            </h2>
            <DrawHistory draws={previousDrawsList} />
          </div>
        )}

        {/* Lobby Chat */}
        <div className="mt-8">
          <LobbyChat contentId="lobby:lottery" />
        </div>
      </main>

      {/* Rules Modal */}
      <RulesModal
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        title="TOTO Lottery Rules"
      >
        <div className="space-y-4">
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">How to Play</h3>
            <p>
              Pick 6 numbers from 1 to 49, or use Quick Pick for random
              selection. Buy a ticket for {formatCredits(LOTTERY_TICKET_PRICE)} credits.
              A draw happens every 5 minutes.
            </p>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Draw</h3>
            <p>
              7 numbers are drawn using{" "}
              <a
                href="https://docs.magicblock.gg/Forever-Games/Randomness/randomness-overview"
                target="_blank"
                rel="noopener noreferrer"
                className="text-gold-primary underline underline-offset-2 hover:text-gold-light"
              >
                MagicBlock Ephemeral VRF
              </a>{" "}
              for provably fair on-chain randomness: 6 main numbers + 1 bonus
              number. Each draw&apos;s VRF transaction can be independently
              verified on Solana Explorer.
            </p>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Prize Groups</h3>
            <ul className="space-y-1 text-text-muted">
              <li>
                <span className="text-text-primary">Group 1 (Jackpot):</span>{" "}
                Match all 6 — 38% of prize pool
              </li>
              <li>
                <span className="text-text-primary">Group 2:</span> Match 5 +
                bonus — 8% of prize pool
              </li>
              <li>
                <span className="text-text-primary">Group 3:</span> Match 5 —
                5.5% of prize pool
              </li>
              <li>
                <span className="text-text-primary">Group 4:</span> Match 4 +
                bonus — 3% of prize pool
              </li>
              <li>
                <span className="text-text-primary">Group 5:</span> Match 4 —
                0.01 credits per winner
              </li>
              <li>
                <span className="text-text-primary">Group 6:</span> Match 3 +
                bonus — 0.005 credits per winner
              </li>
              <li>
                <span className="text-text-primary">Group 7:</span> Match 3 —
                0.003 credits per winner
              </li>
            </ul>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Revenue Split</h3>
            <p>
              Each ticket: 70% to prize pool, 20% to platform treasury, 10% to
              rollover reserve. If no jackpot winner, the prize rolls over.
            </p>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Claiming</h3>
            <p>
              Winners have 72 hours to claim their prize. After the claiming
              window, unclaimed prizes roll into the next draw.
            </p>
          </section>
        </div>
      </RulesModal>

      {/* Buy Multiple Modal */}
      <BuyMultipleModal
        open={multiModalOpen}
        onClose={() => setMultiModalOpen(false)}
        onBuy={async (tickets) => {
          await buyMultipleTickets(tickets);
          setMultiModalOpen(false);
        }}
        buying={buying}
        disabled={!connected}
      />
    </div>
  );
}
