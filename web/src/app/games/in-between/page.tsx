"use client";

import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import type { Table } from "@/idl/in_between";
import { WalletButton } from "@/components/shared/WalletButton";
import { PotDisplay } from "@/components/shared/PotDisplay";
import { PlayingCard } from "@/components/shared/PlayingCard";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { RulesModal } from "@/components/shared/RulesModal";
import { PlayerSeats } from "@/components/in-between/PlayerSeats";
import { BetSlider } from "@/components/in-between/BetSlider";
import { TurnLog } from "@/components/in-between/TurnLog";
import { TableLobby } from "@/components/in-between/TableLobby";
import { CreateTableModal } from "@/components/in-between/CreateTableModal";
import { useInBetweenLobby, useInBetweenTable } from "@/hooks/useInBetween";
import { useCredits } from "@/hooks/useCredits";
import { TableState, TurnState, type TurnLogEntry } from "@/idl/in_between";
import { PublicKey } from "@solana/web3.js";
import { hitsPost } from "@/lib/cardUtils";
import { getSolscanTxUrl } from "@/lib/solana";
import { CLUSTER } from "@/constants";
import toast from "react-hot-toast";
import { GameComments } from "@/components/shared/GameComments";
import { LobbyChat } from "@/components/shared/LobbyChat";

type SortOption = "latest" | "highest-pot" | "lowest-buyin" | "highest-buyin" | "most-players";

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "latest", label: "Latest" },
  { value: "highest-pot", label: "Highest Pot" },
  { value: "lowest-buyin", label: "Lowest Buy-in" },
  { value: "highest-buyin", label: "Highest Buy-in" },
  { value: "most-players", label: "Most Players" },
];

function sortTables(tables: Table[], sort: SortOption): Table[] {
  const sorted = [...tables];
  switch (sort) {
    case "latest":
      return sorted.sort((a, b) => b.createdAt - a.createdAt);
    case "highest-pot":
      return sorted.sort((a, b) => Number(b.pot - a.pot));
    case "lowest-buyin":
      return sorted.sort((a, b) => Number(a.buyInAmount - b.buyInAmount));
    case "highest-buyin":
      return sorted.sort((a, b) => Number(b.buyInAmount - a.buyInAmount));
    case "most-players":
      return sorted.sort((a, b) => b.players.length - a.players.length);
    default:
      return sorted;
  }
}
import { deriveSuit } from "@/lib/cardUtils";
import { formatCredits } from "@/lib/solana";

export default function InBetweenPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-bg-dark">
        <LoadingSpinner />
      </div>
    }>
      <InBetweenContent />
    </Suspense>
  );
}

function InBetweenContent() {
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

  const lobby = useInBetweenLobby();
  const game = useInBetweenTable(view === "table" ? activeTableId : null);
  const lastBetRef = useRef<number | null>(null);
  const { credits, loading: creditsLoading } = useCredits();
  const hasNoCredits = connected && !creditsLoading && credits !== null && credits <= 0;

  const handlePlaceBet = useCallback(
    (amount: bigint, direction?: "up" | "down") => {
      lastBetRef.current = Number(amount);
      game.placeBet(amount, direction);
    },
    [game.placeBet]
  );

  const navigateToTable = useCallback(
    (tableId: bigint) => {
      router.push(`/games/in-between?table=${tableId}`);
    },
    [router]
  );

  const handleJoin = useCallback(
    async (tableId: bigint) => {
      const success = await lobby.joinTable(tableId);
      if (success) {
        navigateToTable(tableId);
      }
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
    async (buyInSol: number, maxPlayers: number) => {
      const tableId = await lobby.createTable(buyInSol, maxPlayers);
      if (tableId !== null) {
        navigateToTable(tableId);
      }
      return tableId;
    },
    [lobby, navigateToTable]
  );

  const handleBackToLobby = useCallback(() => {
    router.push("/games/in-between");
    lobby.refetch();
  }, [lobby, router]);

  const sortedTables = useMemo(
    () => sortTables(lobby.tables, sortBy),
    [lobby.tables, sortBy]
  );

  const displayTables = useMemo(
    () =>
      sortedTables.filter((t) =>
        showArchived ? t.state === TableState.Finished : t.state !== TableState.Finished
      ),
    [sortedTables, showArchived]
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
            <span className="text-2xl">{"\u{1F0CF}"}</span>
            <h1 className="font-[var(--font-noto-serif-sc)] text-xl font-bold text-text-primary">
              In-Between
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
                {showArchived ? "Archived Tables" : "Open Tables"}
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
                  <label htmlFor="sort-tables" className="sr-only">Sort tables</label>
                  <select
                    id="sort-tables"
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
              <div className="flex justify-center py-12">
                <LoadingSpinner />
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
              <div className="flex justify-center py-12">
                <LoadingSpinner />
              </div>
            ) : !game.table ? (
              <div className="rounded-xl border border-border bg-bg-card p-12 text-center">
                <p className="text-text-muted">Table not found</p>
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
                      currentTurnIndex={game.table.currentTurnIndex}
                      currentPlayer={publicKey}
                    />
                  </div>
                  {/* End Game button — host only, active game only */}
                  {game.table.state === TableState.Active &&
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
                {game.table.state === TableState.WaitingForPlayers && (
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
                {game.table.state === TableState.Finished && (() => {
                  const playerIdx = publicKey
                    ? game.table!.players.findIndex((p) => p.equals(publicKey))
                    : -1;
                  const playerBalance = playerIdx >= 0 ? Number(game.table!.balances[playerIdx]) : 0;
                  const isPositive = playerBalance > 0;
                  const isNegative = playerBalance < 0;
                  // Settled = API already processed credits for all players
                  const isSettled = game.table!.settled.some(Boolean);

                  return (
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
                  );
                })()}

                {/* Active Game — Cards + Betting */}
                {game.table.state === TableState.Active && game.currentTurn && (
                  <>
                    {/* Delegation required banner */}
                    {!game.isDelegated && (game.needsDelegation || game.currentTurn.state !== TurnState.WaitingForCards) && (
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
                          <p className="text-xs text-text-muted animate-pulse">
                            Waiting for the host to delegate the table...
                          </p>
                        )}
                      </div>
                    )}

                    {/* Waiting for VRF to deal cards */}
                    {game.currentTurn.state === TurnState.WaitingForCards && (
                      <div className="rounded-xl border border-border bg-bg-card p-6 text-center">
                        <div className="flex items-center justify-center gap-4 sm:gap-8 mb-4">
                          <PlayingCard rank={1} suit="spades" faceUp={false} size="lg" />
                          <div className="flex h-[5.25rem] w-14 items-center justify-center rounded-lg border-2 border-dashed border-border sm:h-[7.5rem] sm:w-20">
                            <span className="text-xl text-text-muted sm:text-2xl">?</span>
                          </div>
                          <PlayingCard rank={1} suit="spades" faceUp={false} size="lg" />
                        </div>
                        <p className="text-sm text-gold-primary animate-pulse">
                          Dealing cards...
                        </p>
                      </div>
                    )}

                    {/* Waiting for VRF to resolve bet */}
                    {game.currentTurn.state === TurnState.BetPlaced && (
                      <div className="rounded-xl border border-border bg-bg-card p-6 text-center">
                        <div className="flex items-center justify-center gap-4 sm:gap-8 mb-4">
                          <PlayingCard
                            rank={game.currentTurn.cardOne}
                            suit={deriveSuit(game.currentTurn.cardOne * 7)}
                            faceUp={true}
                            size="lg"
                          />
                          <div className="flex h-[5.25rem] w-14 items-center justify-center rounded-lg border-2 border-dashed border-gold-primary/50 animate-pulse sm:h-[7.5rem] sm:w-20">
                            <span className="text-xl text-gold-primary sm:text-2xl">?</span>
                          </div>
                          <PlayingCard
                            rank={game.currentTurn.cardTwo}
                            suit={deriveSuit(game.currentTurn.cardTwo * 13)}
                            faceUp={true}
                            size="lg"
                          />
                        </div>
                        <p className="text-sm text-gold-primary animate-pulse">
                          Drawing third card...
                        </p>
                      </div>
                    )}

                    {/* Card Display Area — only when cards are dealt or resolved */}
                    {(game.currentTurn.state === TurnState.CardsDealt || game.currentTurn.state === TurnState.Resolved) && (
                    <div className="rounded-xl border border-border bg-bg-card p-6">
                      <div className="flex items-center justify-center gap-4 sm:gap-8">
                        {/* Card One */}
                        <div className="flex flex-col items-center gap-2">
                          <PlayingCard
                            rank={game.currentTurn.cardOne}
                            suit={deriveSuit(game.currentTurn.cardOne * 7)}
                            faceUp={true}
                            size="lg"
                            animate={true}
                          />
                          <span className="text-xs text-text-muted">Card 1</span>
                        </div>

                        {/* Third Card Zone */}
                        <div className="flex flex-col items-center gap-2">
                          {game.currentTurn.cardThree != null ? (
                            <PlayingCard
                              rank={game.currentTurn.cardThree}
                              suit={deriveSuit(game.currentTurn.cardThree * 11)}
                              faceUp={true}
                              size="lg"
                              animate={true}
                            />
                          ) : (
                            <div className="flex h-[5.25rem] w-14 items-center justify-center rounded-lg border-2 border-dashed border-border sm:h-[7.5rem] sm:w-20">
                              <span className="text-xl text-text-muted sm:text-2xl">?</span>
                            </div>
                          )}
                          <span className="text-xs text-text-muted">
                            {game.currentTurn.cardThree != null
                              ? "Result"
                              : "In-Between?"}
                          </span>
                        </div>

                        {/* Card Two */}
                        <div className="flex flex-col items-center gap-2">
                          <PlayingCard
                            rank={game.currentTurn.cardTwo}
                            suit={deriveSuit(game.currentTurn.cardTwo * 13)}
                            faceUp={true}
                            size="lg"
                            animate={true}
                          />
                          <span className="text-xs text-text-muted">Card 2</span>
                        </div>
                      </div>

                      {/* Outcome overlay */}
                      {game.currentTurn.state === TurnState.Resolved &&
                        game.currentTurn.cardThree != null && (
                          <div className="mt-4 text-center">
                            <ResultBanner
                              cardOne={game.currentTurn.cardOne}
                              cardTwo={game.currentTurn.cardTwo}
                              cardThree={game.currentTurn.cardThree}
                              outcome={game.turnLog[0]?.outcome ?? undefined}
                            />
                          </div>
                        )}

                      {/* Range display */}
                      {game.currentTurn.state === TurnState.CardsDealt && (
                        <div className="mt-4 text-center">
                          <span className="text-sm text-text-muted">
                            Range:{" "}
                            <span className="font-mono text-text-primary">
                              {Math.min(game.currentTurn.cardOne, game.currentTurn.cardTwo)}
                            </span>
                            {" — "}
                            <span className="font-mono text-text-primary">
                              {Math.max(game.currentTurn.cardOne, game.currentTurn.cardTwo)}
                            </span>
                            {game.currentTurn.cardOne === game.currentTurn.cardTwo && (
                              <span className="ml-2 text-gold-primary">
                                (Pair — bet Up or Down!)
                              </span>
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                    )}

                    {/* Bet UI + Your Winnings — side by side */}
                    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_260px] lg:items-stretch">
                      {/* Left — Bet controls / status */}
                      <div className="rounded-xl border border-gold-primary/30 bg-bg-card p-6 flex flex-col">
                        {/* Bet Controls (my turn + cards dealt) */}
                        {game.isMyTurn &&
                          game.currentTurn.state === TurnState.CardsDealt && (
                            <>
                              <h3 className="mb-3 text-sm font-semibold text-gold-primary">
                                {game.currentTurn.cardOne === game.currentTurn.cardTwo
                                  ? "Your Turn — Up or Down?"
                                  : "Your Turn — Place Your Bet"}
                              </h3>
                              <BetSlider
                                maxBet={game.table.pot}
                                playerCredits={credits}
                                onPlaceBet={handlePlaceBet}
                                onSkip={game.skipTurn}
                                disabled={!connected}
                                betting={game.betting}
                                isPair={game.currentTurn.cardOne === game.currentTurn.cardTwo}
                                initialBet={lastBetRef.current ?? undefined}
                              />
                            </>
                          )}

                        {/* Not my turn — waiting */}
                        {!game.isMyTurn &&
                          game.currentTurn.state === TurnState.CardsDealt && (
                            <div className="flex flex-1 flex-col items-center justify-center text-center">
                              <p className="text-sm text-text-muted">
                                Waiting for{" "}
                                <span className="text-gold-primary">
                                  Player {game.table.currentTurnIndex + 1}
                                </span>{" "}
                                to place their bet...
                              </p>
                            </div>
                          )}

                        {/* Bet placed — drawing third card */}
                        {game.currentTurn.state === TurnState.BetPlaced && (
                          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                            <p className="text-sm font-semibold text-gold-primary">
                              Bet Placed
                            </p>
                            <p className="font-mono text-2xl font-bold text-gold-primary">
                              {formatCredits(Number(game.currentTurn.betAmount))} credits
                            </p>
                            <p className="text-xs text-text-muted animate-pulse">
                              Drawing third card...
                            </p>
                          </div>
                        )}

                        {/* Waiting for VRF deal */}
                        {game.currentTurn.state === TurnState.WaitingForCards && (
                          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                            <p className="text-sm font-semibold text-gold-primary">
                              New Round
                            </p>
                            <p className="text-xs text-text-muted animate-pulse">
                              Dealing cards...
                            </p>
                          </div>
                        )}

                        {/* Resolved — show result (You won/lost x credits) + txn hash + deal next */}
                        {game.currentTurn.state === TurnState.Resolved &&
                          game.table.state === TableState.Active && (() => {
                            const turn = game.currentTurn;
                            const betDisplay = formatCredits(Number(turn.betAmount));
                            const isMyResolvedTurn =
                              publicKey != null && turn.player.equals(publicKey);
                            const cardThree = turn.cardThree;
                            const post =
                              cardThree != null &&
                              hitsPost(turn.cardOne, turn.cardTwo, cardThree);
                            // For resolved turns, check the turn log for the actual outcome
                            // (pair wins are determined by direction in the hook, not by card positions)
                            const latestLog = game.turnLog[0];
                            const won = latestLog?.outcome === "win";
                            const lost = !won;
                            const lostAmountDisplay =
                              post ? formatCredits(Number(turn.betAmount) * 2) : formatCredits(Number(turn.betAmount));
                            return (
                              <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
                                <div>
                                  {isMyResolvedTurn ? (
                                    <>
                                      {won ? (
                                        <p className="font-mono text-2xl font-bold text-green-win">
                                          You won {betDisplay} credits
                                        </p>
                                      ) : (
                                        <p className="font-mono text-2xl font-bold text-red-light">
                                          You lost {lostAmountDisplay} credits
                                          {post ? " (hit the post)" : ""}
                                        </p>
                                      )}
                                      {game.lastBetSignature && (
                                        <div className="mt-2 flex items-center gap-1.5">
                                          {game.isDelegated ? (
                                            <span className="text-xs text-gold-primary/60">
                                              ER tx:{" "}
                                              <span className="font-mono">
                                                {game.lastBetSignature.slice(0, 8)}...{game.lastBetSignature.slice(-8)}
                                              </span>
                                            </span>
                                          ) : (
                                            <a
                                              href={getSolscanTxUrl(game.lastBetSignature, CLUSTER)}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="text-xs text-gold-primary underline underline-offset-2 hover:text-gold-light"
                                            >
                                              View transaction
                                            </a>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              navigator.clipboard.writeText(game.lastBetSignature!);
                                              toast.success("Copied!", { duration: 1500, id: "copy-sig" });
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
                                    </>
                                  ) : (
                                    <p className="text-sm text-text-muted">
                                      Bet resolved: {betDisplay} credits
                                      {cardThree != null
                                        ? won
                                          ? " — won"
                                          : post
                                            ? " — lost (hit the post)"
                                            : " — lost"
                                        : " — skipped"}
                                    </p>
                                  )}
                                </div>
                                <button
                                  onClick={game.dealNext}
                                  disabled={game.dealing}
                                  className="rounded-lg bg-gold-primary px-6 py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 disabled:pointer-events-none focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                                >
                                  {game.dealing ? "Dealing..." : "Deal Next Hand"}
                                </button>
                              </div>
                            );
                          })()}
                      </div>

                      {/* Right — Your Winnings */}
                      <YourWinnings
                        turnLog={game.turnLog}
                        buyIn={Number(game.table.buyInAmount)}
                        currentPlayer={publicKey}
                        balances={game.table.balances}
                        players={game.table.players}
                      />
                    </div>
                  </>
                )}

                {/* Turn Log */}
                {game.turnLog.length > 0 && (
                  <div className="rounded-xl border border-border bg-bg-card p-4">
                    <h3 className="mb-2 text-sm font-semibold text-text-muted">
                      Turn History
                    </h3>
                    <TurnLog entries={game.turnLog} />
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Lobby Chat or Table Comments */}
        <div className="mt-8">
          {view === "table" && activeTableId !== null ? (
            <GameComments contentId={`table:in-between:${activeTableId}`} />
          ) : (
            <LobbyChat contentId="lobby:in-between" />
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
        title="In-Between Rules"
      >
        <div className="space-y-4">
          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">How to Play</h3>
            <p>
              Players join a table and each pay a buy-in to form a shared pot.
              Players take turns. On your turn, two cards are dealt face-up. You
              bet on whether a third card will fall strictly between the two.
            </p>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Card Values</h3>
            <p>
              Ace = 1, 2–10 = face value, Jack = 11, Queen = 12, King = 13.
              Suits are irrelevant — only the numeric value matters.
            </p>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Outcomes</h3>
            <ul className="space-y-1 text-text-muted">
              <li>
                <span className="text-green-win">In-Between:</span> Third card
                is strictly between the two boundary cards. You win your bet from
                the pot.
              </li>
              <li>
                <span className="text-red-light">Outside:</span> Third card is
                outside the range. You pay your bet into the pot.
              </li>
              <li>
                <span className="text-red-light">Hit the Post:</span> Third card
                equals either boundary card. You pay{" "}
                <strong>2x your bet</strong> into the pot!
              </li>
            </ul>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-gold-primary">Special Cases</h3>
            <p>
              If you get a pair (both boundary cards are the same), you bet on
              whether the third card will be <strong>higher (Up)</strong> or{" "}
              <strong>lower (Down)</strong> than the pair value. If the third
              card matches the pair value, it counts as a post — you pay{" "}
              <strong>2x your bet</strong> into the pot. The game ends when the
              pot reaches zero.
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
// Result banner sub-component
// ---------------------------------------------------------------------------

function ResultBanner({
  cardOne,
  cardTwo,
  cardThree,
  outcome,
}: {
  cardOne: number;
  cardTwo: number;
  cardThree: number;
  outcome?: "win" | "loss" | "post";
}) {
  const pairMode = cardOne === cardTwo;
  const lower = Math.min(cardOne, cardTwo);
  const upper = Math.max(cardOne, cardTwo);
  const post = cardThree === cardOne || cardThree === cardTwo;

  if (pairMode) {
    if (post) {
      return (
        <div className="inline-block rounded-lg bg-red-primary/20 px-4 py-2 loss-glow">
          <span className="text-lg font-bold text-red-light">
            Same card! Double penalty!
          </span>
        </div>
      );
    }
    if (outcome === "win") {
      return (
        <div className="inline-block rounded-lg bg-green-win/20 px-4 py-2 win-glow">
          <span className="text-lg font-bold text-green-win">
            Correct! You win!
          </span>
        </div>
      );
    }
    return (
      <div className="inline-block rounded-lg bg-red-primary/20 px-4 py-2 loss-glow">
        <span className="text-lg font-bold text-red-light">
          Wrong guess — You lose.
        </span>
      </div>
    );
  }

  const win = cardThree > lower && cardThree < upper;

  if (win) {
    return (
      <div className="inline-block rounded-lg bg-green-win/20 px-4 py-2 win-glow">
        <span className="text-lg font-bold text-green-win">
          In-Between! You win!
        </span>
      </div>
    );
  }

  if (post) {
    return (
      <div className="inline-block rounded-lg bg-red-primary/20 px-4 py-2 loss-glow">
        <span className="text-lg font-bold text-red-light">
          Hit the Post! Double penalty!
        </span>
      </div>
    );
  }

  return (
    <div className="inline-block rounded-lg bg-red-primary/20 px-4 py-2 loss-glow">
      <span className="text-lg font-bold text-red-light">
        Outside — You lose.
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Your Winnings sidebar
// ---------------------------------------------------------------------------

function YourWinnings({
  turnLog,
  buyIn,
  currentPlayer,
  balances,
  players,
}: {
  turnLog: TurnLogEntry[];
  buyIn: number;
  currentPlayer: PublicKey | null;
  balances: bigint[];
  players: PublicKey[];
}) {
  const myEntries = currentPlayer
    ? turnLog.filter((e) => e.player.equals(currentPlayer))
    : [];

  // Use on-chain balances as the authoritative P&L (never resets, tracks everything)
  const playerIdx = currentPlayer
    ? players.findIndex((p) => p.equals(currentPlayer))
    : -1;
  const netUnits = playerIdx >= 0 ? Number(balances[playerIdx]) : 0;

  // Win/loss counts from turnLog (best-effort for display)
  let wins = 0;
  let losses = 0;
  for (const entry of myEntries) {
    if (entry.outcome === "win") wins++;
    else losses++;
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
      <div className="grid grid-cols-2 gap-3 mb-5">
        <div className="rounded-lg bg-bg-surface p-3">
          <p className="text-[10px] uppercase tracking-wider text-text-muted">Wins</p>
          <p className="font-mono text-lg font-bold text-green-win">{wins}</p>
        </div>
        <div className="rounded-lg bg-bg-surface p-3">
          <p className="text-[10px] uppercase tracking-wider text-text-muted">Losses</p>
          <p className="font-mono text-lg font-bold text-red-light">{losses}</p>
        </div>
      </div>

      {/* Spacer to push footer down */}
      <div className="flex-1" />

      {/* Buy-in reminder */}
      <div className="border-t border-border pt-3">
        <div className="flex items-center justify-between text-xs">
          <span className="text-text-muted">Buy-in</span>
          <span className="font-mono text-text-primary">{buyInDisplay} credits</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-text-muted">Rounds played</span>
          <span className="font-mono text-text-primary">{myEntries.length}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-text-muted">Win rate</span>
          <span className="font-mono text-text-primary">
            {myEntries.length > 0
              ? `${Math.round((wins / myEntries.length) * 100)}%`
              : "—"}
          </span>
        </div>
      </div>

      {/* Empty state */}
      {myEntries.length === 0 && (
        <p className="mt-4 text-center text-xs text-text-muted">
          Place your first bet to start tracking
        </p>
      )}
    </div>
  );
}
