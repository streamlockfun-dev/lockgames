"use client";

import { Suspense, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { WalletButton } from "@/components/shared/WalletButton";
import { useStaking } from "@/hooks/useStaking";
import { LOCK_TOKEN_DECIMALS } from "@/constants";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

function formatLock(baseUnits: bigint): string {
  const value = Number(baseUnits) / UNIT;
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatTimeLeft(lockedUntil: bigint): string {
  const now = Date.now() / 1000;
  const diff = Number(lockedUntil) - now;
  if (diff <= 0) return "Unlocked";
  const hours = Math.floor(diff / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

const LOCK_HOUR_OPTIONS = [1, 6, 12, 24, 48, 72] as const;

function StakingPageInner() {
  const { connected } = useWallet();
  const {
    lockBalance,
    stakes,
    stakePdas,
    loading,
    staking,
    unstaking,
    fauceting,
    faucetMint,
    stakeLock,
    unstakeLock,
    getMultiplier,
    calculateCredits,
    refetch,
  } = useStaking();

  const [stakeInput, setStakeInput] = useState("");
  const [lockHours, setLockHours] = useState(1);
  const [faucetInput, setFaucetInput] = useState("100");

  const parsedStakeAmount = useMemo(() => {
    const n = parseFloat(stakeInput);
    if (isNaN(n) || n <= 0) return BigInt(0);
    return BigInt(Math.floor(n * UNIT));
  }, [stakeInput]);

  const parsedFaucetAmount = useMemo(() => {
    const n = parseFloat(faucetInput);
    if (isNaN(n) || n <= 0) return BigInt(0);
    return BigInt(Math.floor(n * UNIT));
  }, [faucetInput]);

  const multiplier = getMultiplier(lockHours);
  const previewCredits = parsedStakeAmount > BigInt(0)
    ? calculateCredits(parsedStakeAmount, lockHours)
    : BigInt(0);

  const canStake =
    connected &&
    !staking &&
    !loading &&
    parsedStakeAmount > BigInt(0) &&
    parsedStakeAmount <= lockBalance;

  const canFaucet = connected && !fauceting && !loading && parsedFaucetAmount > BigInt(0);

  const handleStake = useCallback(async () => {
    if (!canStake) return;
    await stakeLock(parsedStakeAmount, lockHours);
    setStakeInput("");
  }, [canStake, parsedStakeAmount, lockHours, stakeLock]);

  const handleFaucet = useCallback(async () => {
    if (!canFaucet) return;
    await faucetMint(parsedFaucetAmount);
    setFaucetInput("");
  }, [canFaucet, parsedFaucetAmount, faucetMint]);

  const handleUnstake = useCallback(
    async (stakePda: PublicKey) => {
      await unstakeLock(stakePda);
    },
    [unstakeLock]
  );

  const handleMaxStake = () => {
    const value = Number(lockBalance) / UNIT;
    setStakeInput(value.toString());
  };

  // Total credited across active stakes
  const totalCredits = stakes.reduce(
    (acc, s) => acc + s.creditedAmount,
    BigInt(0)
  );
  const totalStaked = stakes.reduce(
    (acc, s) => acc + s.lockAmount,
    BigInt(0)
  );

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
            <h1 className="font-[var(--font-space-grotesk)] text-xl font-bold text-text-primary">
              Stake $LOCK
            </h1>
          </div>
          <WalletButton />
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-6 space-y-6">
        {/* Info Banner */}
        <div className="rounded-xl border border-border bg-bg-card p-6 text-center">
          <p className="text-sm text-text-muted">
            Stake your <span className="text-gold-primary font-semibold">$LOCK</span> tokens
            with a lock-up period to earn <span className="text-gold-primary font-semibold">credits</span>.
            Longer lock-ups earn more credits (up to 1.5x at 72 hours).
          </p>
        </div>

        {/* Overview Cards */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              $LOCK Balance
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-text-primary">
              {loading ? (
                <span className="animate-pulse text-text-muted">...</span>
              ) : connected ? (
                formatLock(lockBalance)
              ) : (
                "—"
              )}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              Total Staked
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-text-primary">
              {loading ? (
                <span className="animate-pulse text-text-muted">...</span>
              ) : connected ? (
                formatLock(totalStaked)
              ) : (
                "—"
              )}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
              Active Credits
            </p>
            <p className="mt-2 font-mono text-2xl font-bold text-gold-primary">
              {loading ? (
                <span className="animate-pulse text-text-muted">...</span>
              ) : connected ? (
                formatLock(totalCredits)
              ) : (
                "—"
              )}
            </p>
          </div>
        </div>

        {/* Step 1: Faucet (Devnet) */}
        <div className="rounded-xl border border-border bg-bg-card p-6">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gold-primary text-xs font-bold text-bg-dark">1</span>
            <h2 className="font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
              Get $LOCK (Devnet Faucet)
            </h2>
          </div>
          <p className="mt-1 text-xs text-text-muted">
            Mint up to 1,000 $LOCK per transaction (devnet only).
          </p>
          <div className="mt-4 flex gap-3">
            <input
              type="text"
              inputMode="decimal"
              placeholder="100"
              value={faucetInput}
              onChange={(e) => {
                const v = e.target.value;
                if (/^\d*\.?\d*$/.test(v)) setFaucetInput(v);
              }}
              disabled={!connected || loading}
              className="w-full rounded-lg bg-bg-surface px-4 py-2.5 font-mono text-sm text-text-primary placeholder-text-muted outline-none disabled:opacity-50"
            />
            <button
              type="button"
              onClick={handleFaucet}
              disabled={!canFaucet}
              className="shrink-0 rounded-lg bg-gold-primary px-4 py-2.5 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50"
            >
              {fauceting ? "Minting..." : "Mint $LOCK"}
            </button>
          </div>
        </div>

        {/* Step 2: Stake Card */}
        <div className="rounded-xl border border-border bg-bg-card p-6">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gold-primary text-xs font-bold text-bg-dark">2</span>
            <h2 className="font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
              Stake $LOCK
            </h2>
          </div>

          <div className="mt-6 space-y-4">
            {/* Amount */}
            <div className="rounded-lg bg-bg-surface p-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                  Amount
                </label>
                <button
                  type="button"
                  onClick={handleMaxStake}
                  disabled={!connected || loading}
                  className="text-xs text-gold-primary transition-colors hover:text-gold-light disabled:opacity-50"
                >
                  Max: {connected && !loading ? formatLock(lockBalance) : "—"}
                </button>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={stakeInput}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (/^\d*\.?\d*$/.test(v)) setStakeInput(v);
                  }}
                  disabled={!connected || loading}
                  className="w-full bg-transparent font-mono text-2xl font-bold text-text-primary placeholder-text-muted outline-none disabled:opacity-50"
                />
                <span className="shrink-0 rounded-lg bg-bg-card px-3 py-1.5 text-sm font-semibold text-gold-primary">
                  $LOCK
                </span>
              </div>
            </div>

            {/* Lock Duration */}
            <div className="rounded-lg bg-bg-surface p-4">
              <label className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                Lock Duration
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                {LOCK_HOUR_OPTIONS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setLockHours(h)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
                      lockHours === h
                        ? "bg-gold-primary text-bg-dark"
                        : "bg-bg-card text-text-muted hover:text-text-primary"
                    }`}
                  >
                    {h}h
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between text-sm">
                <span className="text-text-muted">
                  Multiplier: <span className="text-gold-primary font-semibold">{multiplier.toFixed(2)}x</span>
                </span>
                {previewCredits > BigInt(0) && (
                  <span className="text-text-muted">
                    Credits: <span className="text-gold-primary font-semibold">{formatLock(previewCredits)}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Stake Button */}
          <button
            type="button"
            onClick={handleStake}
            disabled={!canStake}
            className="mt-6 w-full rounded-lg bg-gold-primary px-4 py-3 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
          >
            {!connected
              ? "Connect Wallet"
              : staking
              ? "Staking..."
              : parsedStakeAmount > lockBalance
              ? "Insufficient $LOCK"
              : `Stake for ${lockHours}h (${multiplier.toFixed(2)}x)`}
          </button>

          {connected &&
            stakeInput &&
            parsedStakeAmount > BigInt(0) &&
            parsedStakeAmount > lockBalance && (
              <p className="mt-2 text-center text-xs text-red-light">
                Insufficient $LOCK balance.
              </p>
            )}
        </div>

        {/* Active Stakes */}
        {connected && stakes.length > 0 && (
          <div className="rounded-xl border border-border bg-bg-card p-6">
            <h2 className="font-[var(--font-space-grotesk)] text-lg font-bold text-text-primary">
              Active Stakes ({stakes.length})
            </h2>
            <div className="mt-4 space-y-3">
              {stakes.map((stake, idx) => {
                const isUnlocked =
                  Date.now() / 1000 >= Number(stake.lockedUntil);
                return (
                  <div
                    key={stakePdas[idx].toBase58()}
                    className="flex items-center justify-between rounded-lg bg-bg-surface p-4"
                  >
                    <div className="space-y-1">
                      <p className="font-mono text-sm font-bold text-text-primary">
                        {formatLock(stake.lockAmount)} $LOCK
                      </p>
                      <p className="text-xs text-text-muted">
                        {stake.lockDuration}h lock &middot;{" "}
                        {formatLock(stake.creditedAmount)} credits &middot;{" "}
                        <span
                          className={
                            isUnlocked ? "text-green-400" : "text-gold-primary"
                          }
                        >
                          {formatTimeLeft(stake.lockedUntil)}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!isUnlocked || unstaking}
                      onClick={() => handleUnstake(stakePdas[idx])}
                      className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text-muted transition-colors hover:border-gold-primary hover:text-gold-primary disabled:opacity-40"
                    >
                      {unstaking ? "..." : isUnlocked ? "Unstake" : "Locked"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* How it works */}
        <div className="rounded-xl border border-border bg-bg-card p-6">
          <h3 className="font-[var(--font-space-grotesk)] text-sm font-bold text-text-primary">
            How it works
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-text-muted">
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">1.</span>
              <span>
                <strong className="text-text-primary">Get $LOCK:</strong>{" "}
                Use the devnet faucet to mint $LOCK tokens to your wallet.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">2.</span>
              <span>
                <strong className="text-text-primary">Stake:</strong>{" "}
                Lock your $LOCK with a duration (1–72 hours). Longer locks earn more credits
                (1.0x at 1h, up to 1.5x at 72h).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">3.</span>
              <span>
                <strong className="text-text-primary">Play:</strong>{" "}
                Use credits to play In-Between, buy lottery tickets, and more.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="mt-0.5 text-gold-primary">4.</span>
              <span>
                <strong className="text-text-primary">Unstake:</strong>{" "}
                After the lock-up expires, withdraw your $LOCK. Credits earned remain active.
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
