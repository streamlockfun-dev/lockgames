"use client";

import { Suspense, useState, useCallback } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletButton } from "@/components/shared/WalletButton";
import { useStaking } from "@/hooks/useStaking";
import { GAME_TOKEN_DECIMALS } from "@/constants";

function StakingPageInner() {
  const { connected } = useWallet();
  const {
    config,
    lockBalance,
    gameBalance,
    loading,
    converting,
    convertLockToGame,
    convertGameToLock,
    refetch,
  } = useStaking();

  // Direction: "lock-to-game" or "game-to-lock"
  const [direction, setDirection] = useState<"lock-to-game" | "game-to-lock">(
    "lock-to-game"
  );
  const [inputValue, setInputValue] = useState("");

  const UNIT = 10 ** GAME_TOKEN_DECIMALS;

  const formatBalance = (baseUnits: bigint) => {
    const value = Number(baseUnits) / UNIT;
    return value.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  const sourceToken = direction === "lock-to-game" ? "$LOCK" : "$GAME";
  const destToken = direction === "lock-to-game" ? "$GAME" : "$LOCK";
  const sourceBalance =
    direction === "lock-to-game" ? lockBalance : gameBalance;

  const parsedAmount = (() => {
    const n = parseFloat(inputValue);
    if (isNaN(n) || n <= 0) return BigInt(0);
    return BigInt(Math.floor(n * UNIT));
  })();

  const canConvert =
    connected &&
    !converting &&
    !loading &&
    parsedAmount > BigInt(0) &&
    parsedAmount <= sourceBalance;

  const handleConvert = useCallback(async () => {
    if (!canConvert) return;
    if (direction === "lock-to-game") {
      await convertLockToGame(parsedAmount);
    } else {
      await convertGameToLock(parsedAmount);
    }
    setInputValue("");
  }, [canConvert, direction, parsedAmount, convertLockToGame, convertGameToLock]);

  const handleMax = () => {
    const value = Number(sourceBalance) / UNIT;
    setInputValue(value.toString());
  };

  const handleSwapDirection = () => {
    setDirection((d) =>
      d === "lock-to-game" ? "game-to-lock" : "lock-to-game"
    );
    setInputValue("");
  };

  return (
    <div className="min-h-screen bg-bg-dark">
      {/* Header */}
      <header className="border-b border-border bg-bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-text-muted transition-colors hover:text-text-primary"
              aria-label="Back to lobby"
            >
              &larr;
            </Link>
            <span className="text-2xl">{"\u{1F504}"}</span>
            <h1 className="font-[var(--font-noto-serif-sc)] text-xl font-bold text-text-primary">
              $LOCK &harr; $GAME
            </h1>
          </div>
          <WalletButton />
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-6 space-y-6">
        {/* Info Banner */}
        <div className="rounded-xl border border-border bg-bg-card p-6 text-center">
          <p className="text-sm text-text-muted">
            Convert your <span className="text-gold-primary font-semibold">$LOCK</span> tokens
            to <span className="text-gold-primary font-semibold">$GAME</span> (and back) at a
            1:1 rate. $GAME is the in-game currency used for all betting across Lock Games.
          </p>
        </div>

        {/* Balances */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              $LOCK Balance
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-text-primary">
              {loading ? (
                <span className="animate-pulse text-text-muted">...</span>
              ) : connected ? (
                formatBalance(lockBalance)
              ) : (
                "—"
              )}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              $GAME Balance
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-gold-primary">
              {loading ? (
                <span className="animate-pulse text-text-muted">...</span>
              ) : connected ? (
                formatBalance(gameBalance)
              ) : (
                "—"
              )}
            </p>
          </div>
        </div>

        {/* Conversion Card */}
        <div className="rounded-xl border border-border bg-bg-card p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-[var(--font-noto-serif-sc)] text-lg font-bold text-text-primary">
              Convert
            </h2>
            <span className="text-xs text-text-muted">Rate: 1:1</span>
          </div>

          <div className="mt-6 space-y-4">
            {/* From */}
            <div className="rounded-lg bg-bg-surface p-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                  From
                </label>
                <button
                  type="button"
                  onClick={handleMax}
                  disabled={!connected || loading}
                  className="text-xs text-gold-primary transition-colors hover:text-gold-light disabled:opacity-50"
                >
                  Max: {connected && !loading ? formatBalance(sourceBalance) : "—"}
                </button>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={inputValue}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^\d*\.?\d*$/.test(v)) setInputValue(v);
                  }}
                  disabled={!connected || loading}
                  className="w-full bg-transparent font-mono text-2xl font-bold text-text-primary placeholder-text-muted outline-none disabled:opacity-50"
                />
                <span className="shrink-0 rounded-lg bg-bg-card px-3 py-1.5 text-sm font-semibold text-gold-primary">
                  {sourceToken}
                </span>
              </div>
            </div>

            {/* Swap Direction Button */}
            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleSwapDirection}
                className="rounded-full border border-border bg-bg-surface p-2 text-text-muted transition-colors hover:border-gold-primary hover:text-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                aria-label="Swap direction"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 20 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M5 13L10 18L15 13M5 7L10 2L15 7"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>

            {/* To */}
            <div className="rounded-lg bg-bg-surface p-4">
              <label className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                To
              </label>
              <div className="mt-2 flex items-center gap-3">
                <span className="w-full font-mono text-2xl font-bold text-text-primary">
                  {inputValue && parsedAmount > BigInt(0)
                    ? inputValue
                    : "0.00"}
                </span>
                <span className="shrink-0 rounded-lg bg-bg-card px-3 py-1.5 text-sm font-semibold text-gold-primary">
                  {destToken}
                </span>
              </div>
            </div>
          </div>

          {/* Convert Button */}
          <button
            type="button"
            onClick={handleConvert}
            disabled={!canConvert}
            className="mt-6 w-full rounded-lg bg-gold-primary px-4 py-3 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
          >
            {!connected
              ? "Connect Wallet"
              : converting
              ? "Converting..."
              : parsedAmount > sourceBalance
              ? `Insufficient ${sourceToken}`
              : `Convert ${sourceToken} to ${destToken}`}
          </button>

          {/* Insufficient balance warning */}
          {connected &&
            inputValue &&
            parsedAmount > BigInt(0) &&
            parsedAmount > sourceBalance && (
              <p className="mt-2 text-center text-xs text-red-light">
                Insufficient {sourceToken} balance.
              </p>
            )}
        </div>

        {/* How it works */}
        <div className="rounded-xl border border-border bg-bg-card p-6">
          <h3 className="font-[var(--font-noto-serif-sc)] text-sm font-bold text-text-primary">
            How it works
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-text-muted">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">1.</span>
              <span>
                <strong className="text-text-primary">$LOCK to $GAME:</strong>{" "}
                Your $LOCK tokens are deposited into a vault, and an equal amount of $GAME is minted to your wallet.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">2.</span>
              <span>
                <strong className="text-text-primary">$GAME to $LOCK:</strong>{" "}
                Your $GAME tokens are burned, and an equal amount of $LOCK is returned from the vault.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">3.</span>
              <span>
                Use <strong className="text-text-primary">$GAME</strong> to place
                bets in In-Between, buy lottery tickets, and more.
              </span>
            </li>
          </ul>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border py-6 text-center text-xs text-text-muted">
        Built by 0xHao_&nbsp;&middot;&nbsp;Powered by MagicBlock
      </footer>
    </div>
  );
}

export default function StakingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-bg-dark">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-gold-primary border-t-transparent" />
        </div>
      }
    >
      <StakingPageInner />
    </Suspense>
  );
}
