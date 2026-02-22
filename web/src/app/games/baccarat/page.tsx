"use client";

import { Suspense, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletButton } from "@/components/shared/WalletButton";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { RulesModal } from "@/components/shared/RulesModal";
import { PlayerSeats } from "@/components/baccarat/PlayerSeats";
import { ActionPanel } from "@/components/baccarat/ActionPanel";
import { HandDisplay } from "@/components/baccarat/HandDisplay";
import { RoundHistory } from "@/components/baccarat/RoundHistory";
import { TableLobby } from "@/components/baccarat/TableLobby";
import { CreateTableModal } from "@/components/baccarat/CreateTableModal";
import { useBaccaratLobby, useBaccaratTable } from "@/hooks/useBaccarat";
import {
  BaccaratTableState,
  RoundPhase,
  PlayerAction,
  RoundOutcome,
  type BaccaratTable,
  type RoundLogEntry,
} from "@/idl/baccarat";
import { lamportsToSol } from "@/lib/solana";

type SortOption = "latest" | "highest-bet" | "lowest-bet" | "most-players";

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "latest", label: "Latest" },
  { value: "highest-bet", label: "Highest Max Bet" },
  { value: "lowest-bet", label: "Lowest Max Bet" },
  { value: "most-players", label: "Most Players" },
];

function sortTables(
  tables: BaccaratTable[],
  sort: SortOption
): BaccaratTable[] {
  const sorted = [...tables];
  switch (sort) {
    case "latest":
      return sorted.sort((a, b) => b.createdAt - a.createdAt);
    case "highest-bet":
      return sorted.sort(
        (a, b) => Number(b.maxBetLamports - a.maxBetLamports)
      );
    case "lowest-bet":
      return sorted.sort(
        (a, b) => Number(a.maxBetLamports - b.maxBetLamports)
      );
    case "most-players":
      return sorted.sort((a, b) => b.players.length - a.players.length);
    default:
      return sorted;
  }
}

export default function BaccaratPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-bg-dark">
          <LoadingSpinner />
        </div>
      }
    >
      <BaccaratContent />
    </Suspense>
  );
}

function BaccaratContent() {
  const { publicKey, connected } = useWallet();
  const searchParams = useSearchParams();
  const router = useRouter();

  const tableParam = searchParams.get("table");
  const activeTableId = tableParam ? BigInt(tableParam) : null;
  const view = activeTableId !== null ? "table" : "lobby";

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("latest");

  const lobby = useBaccaratLobby();
  const game = useBaccaratTable(view === "table" ? activeTableId : null);

  const navigateToTable = useCallback(
    (tableId: bigint) => {
      router.push(`/games/baccarat?table=${tableId}`);
    },
    [router]
  );

  const handleJoin = useCallback(
    async (tableId: bigint) => {
      const success = await lobby.joinTable(tableId);
      if (success) navigateToTable(tableId);
    },
    [lobby, navigateToTable]
  );

  const handleSelect = useCallback(
    (tableId: bigint) => {
      navigateToTable(tableId);
    },
    [navigateToTable]
  );

  const handleCreate = useCallback(
    async (maxBetSol: number, maxPlayers: number) => {
      const tableId = await lobby.createTable(maxBetSol, maxPlayers);
      if (tableId !== null) navigateToTable(tableId);
      return tableId;
    },
    [lobby, navigateToTable]
  );

  const handleBackToLobby = useCallback(() => {
    router.push("/games/baccarat");
    lobby.refetch();
  }, [lobby, router]);

  const sortedTables = useMemo(
    () => sortTables(lobby.tables, sortBy),
    [lobby.tables, sortBy]
  );

  // Find current player's hand in the round
  const myHand =
    game.round && publicKey
      ? game.round.playerHands.find((h) => h.player.equals(publicKey))
      : null;

  const isMyDecisionTurn =
    game.phase === RoundPhase.PlayerDecisions &&
    game.round != null &&
    myHand != null &&
    myHand.action === PlayerAction.Waiting &&
    game.round.decisionIndex ===
      game.round.playerHands.findIndex(
        (h) => publicKey && h.player.equals(publicKey)
      );

  return (
    <div className="min-h-screen bg-bg-dark">
      {/* Header */}
      <header className="border-b border-border bg-bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            {view === "lobby" ? (
              <Link
                href="/"
                aria-label="Back to home"
                className="text-text-muted transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:rounded"
              >
                &larr;
              </Link>
            ) : (
              <button
                onClick={handleBackToLobby}
                aria-label="Back to lobby"
                className="text-text-muted transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:rounded"
              >
                &larr;
              </button>
            )}
            <span className="text-2xl">{"\u{1F004}"}</span>
            <h1 className="font-[var(--font-noto-serif-sc)] text-xl font-bold text-text-primary">
              Baccarat CNY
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

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-6">
        {/* ============= LOBBY VIEW ============= */}
        {view === "lobby" && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="font-[var(--font-noto-serif-sc)] text-lg font-bold text-text-primary">
                Baccarat Tables
              </h2>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="sort-baccarat" className="sr-only">
                    Sort tables
                  </label>
                  <select
                    id="sort-baccarat"
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as SortOption)
                    }
                    className="rounded-lg border border-border bg-bg-surface px-3 py-2 text-sm text-text-primary outline-none transition-colors hover:border-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  onClick={() => setCreateModalOpen(true)}
                  disabled={!connected}
                  className="rounded-lg bg-gold-primary px-4 py-2 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                >
                  Create Table
                </button>
              </div>
            </div>

            {lobby.loading ? (
              <div className="flex justify-center py-12">
                <LoadingSpinner />
              </div>
            ) : (
              <TableLobby
                tables={sortedTables}
                onJoin={handleJoin}
                onSelect={handleSelect}
                joining={lobby.joining}
                walletPubkey={publicKey}
              />
            )}

            {!connected && (
              <p className="text-center text-sm text-text-muted">
                Connect your wallet to create or join tables
              </p>
            )}
          </div>
        )}

        {/* ============= ACTIVE TABLE VIEW ============= */}
        {view === "table" && (
          <div className="space-y-6">
            {game.loading ? (
              <div className="flex justify-center py-12">
                <LoadingSpinner />
              </div>
            ) : !game.table ? (
              <div className="rounded-xl border border-border bg-bg-card p-12 text-center">
                <p className="text-text-muted">Table not found</p>
              </div>
            ) : (
              <>
                {/* Player Seats */}
                {game.round && (
                  <div className="rounded-xl border border-border bg-bg-card p-4">
                    <PlayerSeats
                      players={game.table.players}
                      currentPlayer={publicKey}
                      playerHands={game.round.playerHands}
                      decisionIndex={
                        game.phase === RoundPhase.PlayerDecisions
                          ? game.round.decisionIndex
                          : undefined
                      }
                    />
                  </div>
                )}

                {/* Waiting for Players */}
                {game.table.state ===
                  BaccaratTableState.WaitingForPlayers && (
                  <div className="rounded-xl border border-border bg-bg-card p-8 text-center">
                    <p className="mb-2 text-lg text-text-primary">
                      Waiting for players...
                    </p>
                    <p className="mb-4 text-sm text-text-muted">
                      {game.table.players.length}/{game.table.maxPlayers}{" "}
                      players joined. Max bet:{" "}
                      {lamportsToSol(Number(game.table.maxBetLamports))} SOL
                    </p>
                    {publicKey &&
                      game.table.players[0]?.equals(publicKey) && (
                        <button
                          onClick={game.startGame}
                          className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                        >
                          Start Game
                        </button>
                      )}
                  </div>
                )}

                {/* Finished */}
                {game.table.state === BaccaratTableState.Finished && (
                  <div className="rounded-xl border border-gold-primary/50 bg-gold-primary/5 p-8 text-center">
                    <p className="mb-2 text-lg font-bold text-gold-primary">
                      Game Over!
                    </p>
                    <button
                      onClick={handleBackToLobby}
                      className="rounded-lg border border-gold-primary px-6 py-2 text-sm font-bold text-gold-primary transition-colors hover:bg-gold-primary/10 focus-visible:ring-2 focus-visible:ring-gold-primary"
                    >
                      Back to Lobby
                    </button>
                  </div>
                )}

                {/* Active Game — Phase-based rendering */}
                {game.table.state === BaccaratTableState.Active && (
                  <>
                    {/* Idle — between rounds */}
                    {game.phase === RoundPhase.Idle && (
                      <div className="rounded-xl border border-border bg-bg-card p-8 text-center">
                        <p className="mb-4 text-lg text-text-primary">
                          {game.roundLog.length === 0
                            ? "Ready to deal the first round"
                            : "Round complete — ready for next"}
                        </p>
                        <button
                          onClick={game.startRound}
                          className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                        >
                          {game.roundLog.length === 0
                            ? "Deal First Round"
                            : "Next Round"}
                        </button>
                      </div>
                    )}

                    {/* Dealing — cards being dealt, dealer hidden */}
                    {game.phase === RoundPhase.Dealing && game.round && (
                      <div className="space-y-4">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />
                        <p className="text-center text-sm text-gold-primary animate-pulse">
                          Dealing cards...
                        </p>
                      </div>
                    )}

                    {/* Player Decisions — draw or stand */}
                    {game.phase === RoundPhase.PlayerDecisions &&
                      game.round && (
                        <div className="space-y-6">
                          <HandDisplay
                            playerHands={game.round.playerHands}
                            dealerHand={game.round.dealerHand}
                            dealerScore={game.round.dealerScore}
                            currentPlayerKey={publicKey}
                            phase={game.phase}
                          />

                          {/* Action panel for current player */}
                          {myHand && (
                            <div className="rounded-xl border border-gold-primary/30 bg-bg-card p-6">
                              <ActionPanel
                                hand={myHand}
                                isMyTurn={isMyDecisionTurn}
                                onDraw={() =>
                                  game.playerDecide(PlayerAction.Draw)
                                }
                                onStand={() =>
                                  game.playerDecide(PlayerAction.Stand)
                                }
                                disabled={!connected}
                              />
                            </div>
                          )}

                          {!myHand && (
                            <div className="rounded-xl border border-border bg-bg-card p-6 text-center">
                              <p className="text-sm text-text-muted">
                                Players are making their decisions...
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Revealing — dealer cards flip face-up, then resolve */}
                    {game.phase === RoundPhase.Revealing && game.round && (
                      <div className="space-y-4">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />
                        <p className="text-center text-sm text-gold-primary animate-pulse">
                          Revealing all hands...
                        </p>
                      </div>
                    )}

                    {/* Resolved — scores compared, outcomes shown */}
                    {game.phase === RoundPhase.Resolved && game.round && (
                      <div className="space-y-6">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />

                        {/* Result summary for current player */}
                        {myHand && myHand.outcome && (
                          <ResolvedPanel
                            outcome={myHand.outcome}
                            myScore={myHand.score}
                            dealerScore={game.round.dealerScore}
                            onNextRound={game.nextRound}
                          />
                        )}

                        {!myHand && (
                          <div className="text-center">
                            <button
                              onClick={game.nextRound}
                              className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                            >
                              Next Round
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Round History */}
                {game.roundLog.length > 0 && (
                  <div className="rounded-xl border border-border bg-bg-card p-4">
                    <h3 className="mb-2 text-sm font-semibold text-text-muted">
                      Round History
                    </h3>
                    <RoundHistory entries={game.roundLog} />
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* Create Table Modal */}
      <CreateTableModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreate={handleCreate}
        creating={lobby.creating}
      />

      {/* Rules Modal */}
      <RulesModal
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        title="Baccarat CNY Rules"
      >
        <div className="space-y-4">
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">
              How to Play
            </h3>
            <p>
              Each player is dealt 2 cards face-up (only you can see your
              own hand). The dealer gets 2 cards face-down. You then choose
              to <strong>Draw</strong> a third card or <strong>Stand</strong>{" "}
              with your current hand. The dealer reveals their hand and draws
              if their score is under 5. Closest to 9 wins!
            </p>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">
              Card Values
            </h3>
            <p>
              Aces = 1, 2-9 = face value, 10/J/Q/K = 0. Hand value is the
              last digit of the sum (e.g. 7 + 8 = 15 = 5).
            </p>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">
              Game Flow
            </h3>
            <ol className="list-decimal list-inside space-y-1 text-text-muted">
              <li>All players receive 2 face-up cards (hidden from others)</li>
              <li>Dealer receives 2 face-down cards</li>
              <li>
                Each player decides: <strong>Draw</strong> (take a 3rd card)
                or <strong>Stand</strong>
              </li>
              <li>Dealer reveals their hand and draws if score is under 5</li>
              <li>All hands are revealed — closest to 9 wins</li>
            </ol>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">
              Natural
            </h3>
            <p>
              If any player or the dealer has a score of 8 or 9 on the first
              two cards, that&apos;s a &quot;Natural&quot; — all hands stand
              immediately and go straight to reveal.
            </p>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">
              Fairness
            </h3>
            <p>
              All card dealing uses VRF (Verifiable Random Function) for
              provably fair randomness. Hands are kept private using TEE
              (Trusted Execution Environment) until the reveal phase.
            </p>
          </section>
        </div>
      </RulesModal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Resolved panel
// ---------------------------------------------------------------------------

function ResolvedPanel({
  outcome,
  myScore,
  dealerScore,
  onNextRound,
}: {
  outcome: RoundOutcome;
  myScore: number;
  dealerScore: number;
  onNextRound: () => void;
}) {
  return (
    <div className="rounded-xl border border-gold-primary/30 bg-bg-card p-6 flex flex-col items-center justify-center gap-4 text-center">
      {outcome === RoundOutcome.Win && (
        <div className="win-glow rounded-lg bg-green-win/20 px-6 py-3">
          <p className="text-2xl font-bold text-green-win">You Win!</p>
          <p className="mt-1 text-sm text-text-muted">
            Your {myScore} beats the dealer&apos;s {dealerScore}
          </p>
        </div>
      )}
      {outcome === RoundOutcome.Lose && (
        <div className="loss-glow rounded-lg bg-red-primary/20 px-6 py-3">
          <p className="text-2xl font-bold text-red-light">You Lose</p>
          <p className="mt-1 text-sm text-text-muted">
            Dealer&apos;s {dealerScore} beats your {myScore}
          </p>
        </div>
      )}
      {outcome === RoundOutcome.Tie && (
        <div className="rounded-lg bg-gold-primary/20 px-6 py-3">
          <p className="text-2xl font-bold text-gold-primary">Tie!</p>
          <p className="mt-1 text-sm text-text-muted">
            Both scored {myScore}
          </p>
        </div>
      )}
      <button
        onClick={onNextRound}
        className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
      >
        Next Round
      </button>
    </div>
  );
}
