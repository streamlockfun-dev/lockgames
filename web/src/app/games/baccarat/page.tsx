"use client";

import { Suspense, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { WalletButton } from "@/components/shared/WalletButton";
import { PotDisplay } from "@/components/shared/PotDisplay";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { RulesModal } from "@/components/shared/RulesModal";
import { PlayerSeats } from "@/components/baccarat/PlayerSeats";
import { ActionPanel } from "@/components/baccarat/ActionPanel";
import { HandDisplay } from "@/components/baccarat/HandDisplay";
import { RoundHistory } from "@/components/baccarat/RoundHistory";
import { TableLobby } from "@/components/baccarat/TableLobby";
import { CreateTableModal } from "@/components/baccarat/CreateTableModal";
import { useBaccaratLobby, useBaccaratTable } from "@/hooks/useBaccarat";
import { useCredits } from "@/hooks/useCredits";
import {
  BaccaratTableState,
  RoundPhase,
  PlayerAction,
  RoundOutcome,
  type BaccaratTable,
  type RoundLogEntry,
} from "@/idl/baccarat";
import { formatCredits } from "@/lib/solana";
import toast from "react-hot-toast";
import { GameComments } from "@/components/shared/GameComments";
import { LobbyChat } from "@/components/shared/LobbyChat";

type SortOption = "latest" | "highest-buyin" | "lowest-buyin" | "most-players";

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "latest", label: "Latest" },
  { value: "highest-buyin", label: "Highest Buy-in" },
  { value: "lowest-buyin", label: "Lowest Buy-in" },
  { value: "most-players", label: "Most Players" },
];

function sortTables(tables: BaccaratTable[], sort: SortOption): BaccaratTable[] {
  const sorted = [...tables];
  switch (sort) {
    case "latest":
      return sorted.sort((a, b) => b.createdAt - a.createdAt);
    case "highest-buyin":
      return sorted.sort((a, b) => Number(b.buyInAmount - a.buyInAmount));
    case "lowest-buyin":
      return sorted.sort((a, b) => Number(a.buyInAmount - b.buyInAmount));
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
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg-dark">
          <LoadingSpinner size="lg" />
          <p className="text-sm text-text-muted">Loading Baccarat...</p>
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
  const [showArchived, setShowArchived] = useState(false);

  const lobby = useBaccaratLobby();
  const game = useBaccaratTable(view === "table" ? activeTableId : null);
  const { credits, loading: creditsLoading } = useCredits();
  const hasNoCredits = connected && !creditsLoading && credits !== null && credits <= 0;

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
    async (buyInCredits: number, maxPlayers: number) => {
      const tableId = await lobby.createTable(buyInCredits, maxPlayers);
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

  const displayTables = useMemo(
    () =>
      sortedTables.filter((t) =>
        showArchived
          ? t.state === BaccaratTableState.Finished
          : t.state !== BaccaratTableState.Finished
      ),
    [sortedTables, showArchived]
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
            <h1 className="font-[var(--font-space-grotesk)] text-xl font-bold text-text-primary">
              Baccarat
            </h1>
            {view === "table" && (
              <span
                className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  game.usePer
                    ? "bg-green-win/20 text-green-win border border-green-win/40"
                    : "bg-gold-primary/10 text-gold-primary border border-gold-primary/30"
                }`}
                title={game.usePer ? "Private Ephemeral Rollup (TEE)" : "Ephemeral Rollup"}
              >
                {game.usePer ? "PER" : "ER"}
              </span>
            )}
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
              <h2 className="font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
                {showArchived ? "Archived Tables" : "Baccarat Tables"}
              </h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowArchived(!showArchived)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark ${
                    showArchived
                      ? "border-gold-primary bg-gold-primary/20 text-gold-primary"
                      : "border-border bg-bg-surface text-text-muted hover:border-gold-primary/60 hover:text-gold-primary"
                  }`}
                >
                  {showArchived ? "Open tables" : "Archived"}
                </button>
                <div className="flex items-center gap-1.5">
                  <label htmlFor="sort-baccarat" className="sr-only">
                    Sort tables
                  </label>
                  <select
                    id="sort-baccarat"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    className="rounded-lg border border-border bg-bg-surface px-3 py-2 text-sm text-text-primary outline-none transition-colors hover:border-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                {!showArchived && (
                <button
                  onClick={() => setCreateModalOpen(true)}
                  disabled={!connected}
                  className="rounded-lg bg-gold-primary px-4 py-2 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                >
                  Create Table
                </button>
                )}
              </div>
            </div>

            {lobby.loading ? (
              <div className="flex flex-col items-center justify-center gap-3 py-12">
                <LoadingSpinner />
                <p className="text-sm text-text-muted">Loading tables...</p>
              </div>
            ) : (
              <TableLobby
                tables={displayTables}
                onJoin={handleJoin}
                onSelect={handleSelect}
                joining={lobby.joining}
                walletPubkey={publicKey}
                emptyMessage={showArchived ? "No archived tables." : undefined}
              />
            )}

            {!connected && (
              <p className="text-center text-sm text-text-muted">
                Connect your wallet to create or join tables.{" "}
                Then{" "}
                <Link href="/staking" className="text-gold-primary underline underline-offset-2 hover:text-gold-light">
                  get credits
                </Link>{" "}
                to play.
              </p>
            )}

            {hasNoCredits && (
              <div className="rounded-xl border border-gold-primary/30 bg-gold-primary/5 p-4 text-center">
                <p className="text-sm text-text-primary">
                  You need credits to play.{" "}
                  <Link href="/staking" className="font-semibold text-gold-primary underline underline-offset-2 hover:text-gold-light">
                    Get $LOCK from the faucet and stake to earn credits
                  </Link>
                </p>
              </div>
            )}
          </div>
        )}

        {/* ============= ACTIVE TABLE VIEW ============= */}
        {view === "table" && (
          <div className="space-y-6">
            {game.loading ? (
              <div className="flex flex-col items-center justify-center gap-3 py-12">
                <LoadingSpinner />
                <p className="text-sm text-text-muted">Loading table...</p>
                <p className="text-xs text-text-muted/60">
                  Taking too long?{" "}
                  <button
                    onClick={() => window.location.reload()}
                    className="text-gold-primary underline underline-offset-2 hover:text-gold-light"
                  >
                    Refresh the page
                  </button>
                </p>
              </div>
            ) : !game.table ? (
              <div className="rounded-xl border border-border bg-bg-card p-12 text-center">
                <p className="text-text-muted">Table not found</p>
                <button
                  onClick={handleBackToLobby}
                  className="mt-3 text-sm text-gold-primary underline underline-offset-2 hover:text-gold-light"
                >
                  Back to Lobby
                </button>
              </div>
            ) : (
              <>
                {/* Players section: Pot (left) + Player Seats + End Game */}
                <div className="rounded-xl border border-border bg-bg-card p-4 flex flex-col sm:flex-row gap-4 sm:gap-6 items-stretch">
                  <div className="flex-shrink-0 sm:border-r sm:border-border sm:pr-6">
                    <PotDisplay
                      amount={game.table.pot}
                      label="Pot"
                      size="sm"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <PlayerSeats
                      players={game.table.players}
                      currentPlayer={publicKey}
                      playerHands={game.round?.playerHands}
                      decisionIndex={
                        game.phase === RoundPhase.PlayerDecisions
                          ? game.round?.decisionIndex
                          : undefined
                      }
                      balances={game.table.balances}
                    />
                  </div>
                  {/* End Game button — host only, active game only */}
                  {game.table.state === BaccaratTableState.Active &&
                    publicKey &&
                    game.table.players[0]?.equals(publicKey) && (
                      <div className="flex-shrink-0 flex items-center sm:border-l sm:border-border sm:pl-6">
                        <button
                          onClick={game.endGame}
                          disabled={game.settling}
                          className="rounded-lg border border-red-primary px-4 py-2 text-xs font-bold text-red-light transition-colors hover:bg-red-primary/10 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-red-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                        >
                          {game.settling ? "Ending..." : "End Game"}
                        </button>
                      </div>
                    )}
                </div>

                {/* Waiting State */}
                {game.table.state === BaccaratTableState.WaitingForPlayers && (
                  <div className="rounded-xl border border-border bg-bg-card p-8 text-center">
                    <p className="mb-2 text-lg text-text-primary">
                      Waiting for players...
                    </p>
                    <p className="mb-4 text-sm text-text-muted">
                      {game.table.players.length}/{game.table.maxPlayers} players
                      joined. Buy-in: {formatCredits(Number(game.table.buyInAmount))} credits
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

                {/* Finished State */}
                {game.table.state === BaccaratTableState.Finished && (() => {
                  const playerIdx = publicKey
                    ? game.table!.players.findIndex((p) => p.equals(publicKey))
                    : -1;
                  const playerBalance = playerIdx >= 0 ? Number(game.table!.balances[playerIdx]) : 0;
                  const isPositive = playerBalance > 0;
                  const isNegative = playerBalance < 0;
                  const isSettled = game.table!.settled.some(Boolean);

                  return (
                    <div className="space-y-6">
                      {/* Game Over + settlement panel */}
                      <div className="rounded-xl border border-gold-primary/50 bg-gold-primary/5 p-8 text-center">
                        <p className="mb-2 text-lg font-bold text-gold-primary">
                          Game Over!
                        </p>

                        {playerIdx >= 0 && (
                          <p className={`mb-3 font-mono text-xl font-bold ${
                            isPositive ? "text-green-win" : isNegative ? "text-red-light" : "text-text-primary"
                          }`}>
                            {isPositive ? "+" : ""}{formatCredits(playerBalance)} credits
                          </p>
                        )}

                        {isSettled || game.settleSignature ? (
                          <>
                            <p className="mb-2 text-sm text-green-win">
                              Credits settled to all players.
                            </p>
                            {game.settleSignature && game.settleSignature !== "settled-via-api" && (
                              <div className="mb-4 flex items-center justify-center gap-1.5">
                                <span className="text-xs text-text-muted">
                                  Tx:{" "}
                                  <span className="font-mono">
                                    {game.settleSignature.slice(0, 8)}...{game.settleSignature.slice(-8)}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(game.settleSignature!);
                                    toast.success("Copied!", { duration: 1500, id: "copy-settle" });
                                  }}
                                  className="inline-flex items-center text-xs text-gold-primary/80 hover:text-gold-light"
                                  title="Copy signature"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" className="h-3 w-3">
                                    <path d="M5.5 3.5A1.5 1.5 0 0 1 7 2h5.5A1.5 1.5 0 0 1 14 3.5V11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 11V3.5Z" />
                                    <path d="M3 5a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 3 14h5.5A1.5 1.5 0 0 0 10 12.5V12H7a2.5 2.5 0 0 1-2.5-2.5V5H3Z" />
                                  </svg>
                                </button>
                              </div>
                            )}
                            <button
                              onClick={handleBackToLobby}
                              className="rounded-lg border border-gold-primary px-6 py-2 text-sm font-bold text-gold-primary transition-colors hover:bg-gold-primary/10 focus-visible:ring-2 focus-visible:ring-gold-primary"
                            >
                              Back to Lobby
                            </button>
                          </>
                        ) : (
                          <>
                            <p className="mb-4 text-sm text-text-muted">
                              Cash out to settle credits for all players.
                            </p>
                            <div className="flex items-center justify-center gap-3">
                              <button
                                onClick={game.cashOut}
                                disabled={game.settling}
                                className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                              >
                                {game.settling ? "Settling..." : "Cash Out"}
                              </button>
                              <button
                                onClick={handleBackToLobby}
                                className="rounded-lg border border-text-muted px-6 py-2 text-sm font-bold text-text-muted transition-colors hover:bg-text-muted/10 focus-visible:ring-2 focus-visible:ring-gold-primary"
                              >
                                Back to Lobby
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Active Game — Phase-based rendering */}
                {game.table.state === BaccaratTableState.Active && (
                  <>
                    {/* Delegation required banner */}
                    {!game.isDelegated && game.needsDelegation && (
                      <div className="rounded-xl border border-red-primary/50 bg-red-primary/10 p-4 text-center">
                        <p className="mb-2 text-sm font-semibold text-red-light">
                          Delegation required to play
                        </p>
                        {publicKey && game.table.players[0]?.equals(publicKey) ? (
                          <>
                            <p className="mb-3 text-xs text-text-muted">
                              The table must be delegated to the Ephemeral Rollup for fast gameplay.
                            </p>
                            <button
                              onClick={game.delegateTable}
                              className="rounded-lg bg-gold-primary px-6 py-2 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light"
                            >
                              Delegate to ER
                            </button>
                          </>
                        ) : (
                          <div className="flex items-center justify-center gap-2">
                            <LoadingSpinner size="sm" />
                            <p className="text-xs text-text-muted">
                              Waiting for the host to delegate the table...
                            </p>
                          </div>
                        )}
                      </div>
                    )}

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
                            ? "Start First Round"
                            : "Next Round"}
                        </button>
                      </div>
                    )}

                    {/* Betting — players place bets before dealing */}
                    {game.phase === RoundPhase.Betting && game.round && (
                      <div className="space-y-6">
                        <div className="rounded-xl border border-gold-primary/30 bg-bg-card p-6 text-center">
                          <h3 className="mb-2 text-sm font-semibold text-gold-primary">
                            Betting Phase
                          </h3>
                          <p className="mb-4 text-xs text-text-muted">
                            All players must place their bets before cards are dealt.
                          </p>

                          {myHand && (
                            <ActionPanel
                              hand={myHand}
                              isMyTurn={true}
                              phase={game.phase}
                              pot={game.table.pot}
                              onDraw={() => {}}
                              onStand={() => {}}
                              onPlaceBet={(amount) => game.placeBet(amount)}
                              disabled={!connected}
                            />
                          )}

                          {!myHand && (
                            <div className="flex items-center justify-center gap-2">
                              <LoadingSpinner size="sm" />
                              <p className="text-sm text-text-muted">
                                Waiting for all players to place their bets...
                              </p>
                            </div>
                          )}
                        </div>

                        {/* Host: deal cards after all bets placed */}
                        {publicKey && game.table.players[0]?.equals(publicKey) && (
                          <div className="text-center">
                            <button
                              onClick={game.dealCards}
                              className="rounded-lg border border-gold-primary px-6 py-2 text-sm font-bold text-gold-primary transition-colors hover:bg-gold-primary/10 focus-visible:ring-2 focus-visible:ring-gold-primary"
                            >
                              Deal Cards
                            </button>
                            <p className="mt-1 text-[10px] text-text-muted">
                              All players must bet first
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Dealing — cards being dealt via VRF */}
                    {game.phase === RoundPhase.Dealing && game.round && (
                      <div className="space-y-4">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />
                        <div className="text-center">
                          <div className="flex items-center justify-center gap-2">
                            <LoadingSpinner size="sm" />
                            <p className="text-sm text-gold-primary">
                              Dealing cards via VRF...
                            </p>
                          </div>
                          <p className="mt-2 text-xs text-text-muted/60">
                            Stuck?{" "}
                            <button
                              onClick={() => window.location.reload()}
                              className="text-gold-primary underline underline-offset-2 hover:text-gold-light"
                            >
                              Refresh the page
                            </button>
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Player Decisions — draw or stand */}
                    {game.phase === RoundPhase.PlayerDecisions && game.round && (
                      <div className="space-y-6">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />

                        {myHand && (
                          <div className="rounded-xl border border-gold-primary/30 bg-bg-card p-6">
                            <ActionPanel
                              hand={myHand}
                              isMyTurn={isMyDecisionTurn}
                              phase={game.phase}
                              pot={game.table.pot}
                              onDraw={() => game.playerDecide(PlayerAction.Draw)}
                              onStand={() => game.playerDecide(PlayerAction.Stand)}
                              onPlaceBet={() => {}}
                              disabled={!connected}
                            />
                          </div>
                        )}

                        {!myHand && (
                          <div className="rounded-xl border border-border bg-bg-card p-6 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <LoadingSpinner size="sm" />
                              <p className="text-sm text-text-muted">
                                Players are making their decisions...
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Dealer Turn — waiting for dealer VRF draw */}
                    {game.phase === RoundPhase.DealerTurn && game.round && (
                      <div className="space-y-4">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />
                        <div className="text-center">
                          <div className="flex items-center justify-center gap-2">
                            <LoadingSpinner size="sm" />
                            <p className="text-sm text-gold-primary">
                              Dealer is drawing via VRF...
                            </p>
                          </div>
                          <p className="mt-2 text-xs text-text-muted/60">
                            Stuck?{" "}
                            <button
                              onClick={() => window.location.reload()}
                              className="text-gold-primary underline underline-offset-2 hover:text-gold-light"
                            >
                              Refresh the page
                            </button>
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Revealing — dealer cards flip face-up */}
                    {game.phase === RoundPhase.Revealing && game.round && (
                      <div className="space-y-4">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />
                        <div className="flex items-center justify-center gap-2">
                          <LoadingSpinner size="sm" />
                          <p className="text-sm text-gold-primary">
                            Revealing all hands...
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Resolved — outcomes shown */}
                    {game.phase === RoundPhase.Resolved && game.round && (
                      <div className="space-y-6">
                        <HandDisplay
                          playerHands={game.round.playerHands}
                          dealerHand={game.round.dealerHand}
                          dealerScore={game.round.dealerScore}
                          currentPlayerKey={publicKey}
                          phase={game.phase}
                        />

                        {myHand && myHand.outcome && (
                          <ResolvedPanel
                            outcome={myHand.outcome}
                            myScore={myHand.score}
                            dealerScore={game.round.dealerScore}
                            betAmount={myHand.betAmount}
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

                {/* Your Winnings — Net P&L panel */}
                {game.table.state === BaccaratTableState.Active && publicKey && (
                  <BaccaratWinnings
                    roundLog={game.roundLog}
                    buyIn={Number(game.table.buyInAmount)}
                    currentPlayer={publicKey}
                    balances={game.table.balances}
                    players={game.table.players}
                  />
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

        {/* Lobby Chat or Table Comments */}
        <div className="mt-8">
          {view === "table" && activeTableId !== null ? (
            <GameComments contentId={`table:baccarat:${activeTableId}`} />
          ) : (
            <LobbyChat contentId="lobby:baccarat" />
          )}
        </div>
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
        title="Baccarat Rules"
      >
        <div className="space-y-4">
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">How to Play</h3>
            <p>
              Each player places a bet, then receives 2 cards face-up (only you
              can see your own hand). The dealer gets 2 cards face-down. You then
              choose to <strong>Draw</strong> a third card or <strong>Stand</strong>{" "}
              with your current hand. The dealer reveals their hand and draws if
              their score is under 5. Closest to 9 wins!
            </p>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Card Values</h3>
            <p>
              Aces = 1, 2-9 = face value, 10/J/Q/K = 0. Hand value is the last
              digit of the sum (e.g. 7 + 8 = 15 = 5).
            </p>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Game Flow</h3>
            <ol className="list-decimal list-inside space-y-1 text-text-muted">
              <li>All players place their bets</li>
              <li>Cards are dealt — each player gets 2 face-up cards (hidden from others)</li>
              <li>Dealer receives 2 face-down cards</li>
              <li>Each player decides: <strong>Draw</strong> (take a 3rd card) or <strong>Stand</strong></li>
              <li>Dealer reveals their hand and draws if score is under 5</li>
              <li>All hands are revealed — closest to 9 wins the bet</li>
            </ol>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Natural</h3>
            <p>
              If any player or the dealer has a score of 8 or 9 on the first two
              cards, that&apos;s a &quot;Natural&quot; — all hands stand immediately
              and go straight to reveal.
            </p>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Fairness</h3>
            <p>
              All card draws use MagicBlock VRF (Verifiable Random Function) —
              provably fair and verifiable on-chain. Table sessions run on
              Ephemeral Rollups for instant, zero-fee interactions.
            </p>
          </section>
        </div>
      </RulesModal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Your Winnings — Net P&L panel (matches In-Between style)
// ---------------------------------------------------------------------------

function BaccaratWinnings({
  roundLog,
  buyIn,
  currentPlayer,
  balances,
  players,
}: {
  roundLog: RoundLogEntry[];
  buyIn: number;
  currentPlayer: PublicKey;
  balances: bigint[];
  players: PublicKey[];
}) {
  // On-chain balance is the authoritative P&L
  const playerIdx = players.findIndex((p) => p.equals(currentPlayer));
  const netUnits = playerIdx >= 0 ? Number(balances[playerIdx]) : 0;

  // Win/loss/tie counts from roundLog
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let roundsPlayed = 0;
  for (const entry of roundLog) {
    const result = entry.playerResults.find((r) => r.player.equals(currentPlayer));
    if (!result) continue;
    roundsPlayed++;
    if (result.outcome === RoundOutcome.Win) wins++;
    else if (result.outcome === RoundOutcome.Lose) losses++;
    else ties++;
  }

  const netDisplay = formatCredits(Math.abs(netUnits));
  const isPositive = netUnits > 0;
  const isNegative = netUnits < 0;
  const buyInDisplay = formatCredits(buyIn);

  return (
    <div className="rounded-xl border border-border bg-bg-card p-5 flex flex-col">
      <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-text-muted">
        Your Winnings
      </h3>

      {/* Net P&L */}
      <div className="mb-5">
        <p className="text-xs text-text-muted">Net P&L</p>
        <p
          className={`font-mono text-2xl font-bold tabular-nums ${
            isPositive
              ? "text-green-win"
              : isNegative
                ? "text-red-light"
                : "text-text-primary"
          }`}
        >
          {isPositive ? "+" : isNegative ? "-" : ""}
          {netDisplay} credits
        </p>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-3 gap-3 mb-5">
        <div className="rounded-lg bg-bg-surface p-3">
          <p className="text-[10px] uppercase tracking-wider text-text-muted">Wins</p>
          <p className="font-mono text-lg font-bold text-green-win">{wins}</p>
        </div>
        <div className="rounded-lg bg-bg-surface p-3">
          <p className="text-[10px] uppercase tracking-wider text-text-muted">Losses</p>
          <p className="font-mono text-lg font-bold text-red-light">{losses}</p>
        </div>
        <div className="rounded-lg bg-bg-surface p-3">
          <p className="text-[10px] uppercase tracking-wider text-text-muted">Ties</p>
          <p className="font-mono text-lg font-bold text-gold-primary">{ties}</p>
        </div>
      </div>

      {/* Footer stats */}
      <div className="border-t border-border pt-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-text-muted">Buy-in</span>
          <span className="font-mono text-text-primary">{buyInDisplay} credits</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-text-muted">Rounds played</span>
          <span className="font-mono text-text-primary">{roundsPlayed}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-text-muted">Win rate</span>
          <span className="font-mono text-text-primary">
            {roundsPlayed > 0
              ? `${Math.round((wins / roundsPlayed) * 100)}%`
              : "\u2014"}
          </span>
        </div>
      </div>

      {/* Empty state */}
      {roundsPlayed === 0 && (
        <p className="mt-4 text-center text-xs text-text-muted">
          Play your first round to start tracking
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Resolved panel sub-component
// ---------------------------------------------------------------------------

function ResolvedPanel({
  outcome,
  myScore,
  dealerScore,
  betAmount,
  onNextRound,
  gameOver = false,
}: {
  outcome: RoundOutcome;
  myScore: number;
  dealerScore: number;
  betAmount: bigint;
  onNextRound: () => void;
  gameOver?: boolean;
}) {
  const won = outcome === RoundOutcome.Win;
  const tied = outcome === RoundOutcome.Tie;
  const betDisplay = formatCredits(Number(betAmount));

  return (
    <div className="rounded-xl border border-gold-primary/30 bg-bg-card p-6 flex flex-col items-center justify-center gap-4 text-center">
      {won && (
        <div className="win-glow rounded-lg bg-green-win/20 px-6 py-3">
          <p className="text-2xl font-bold text-green-win">You Win!</p>
          <p className="mt-1 text-sm text-text-muted">
            Your {myScore} beats the dealer&apos;s {dealerScore}
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-green-win">
            +{betDisplay} credits
          </p>
        </div>
      )}
      {outcome === RoundOutcome.Lose && (
        <div className="loss-glow rounded-lg bg-red-primary/20 px-6 py-3">
          <p className="text-2xl font-bold text-red-light">You Lose</p>
          <p className="mt-1 text-sm text-text-muted">
            Dealer&apos;s {dealerScore} beats your {myScore}
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-red-light">
            -{betDisplay} credits
          </p>
        </div>
      )}
      {tied && (
        <div className="rounded-lg bg-gold-primary/20 px-6 py-3">
          <p className="text-2xl font-bold text-gold-primary">Tie!</p>
          <p className="mt-1 text-sm text-text-muted">
            Both scored {myScore}
          </p>
        </div>
      )}
      {!gameOver && (
        <button
          onClick={onNextRound}
          className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
        >
          Next Round
        </button>
      )}
    </div>
  );
}
