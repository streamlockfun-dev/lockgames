"use client";

import Link from "next/link";
import { WalletButton } from "@/components/shared/WalletButton";
import { GameCard } from "@/components/shared/GameCard";
import { useInBetweenLobby } from "@/hooks/useInBetween";
import { useBaccaratLobby } from "@/hooks/useBaccarat";
import { useLottery } from "@/hooks/useLottery";
import { formatCredits, timeUntil } from "@/lib/solana";
import { TableState } from "@/idl/in_between";
import { BaccaratTableState } from "@/idl/baccarat";

const GAME_CONFIG = [
  {
    title: "In-Between",
    description:
      "Bet on whether the third card lands between two dealt cards. Join a table, build the pot, and test your luck.",
    href: "/games/in-between",
    icon: "\u{1F0CF}",
    accentColor: "red" as const,
  },
  {
    title: "TOTO Lottery",
    description:
      "Pick 6 numbers from 1–49. Provably fair VRF draw every day. Match numbers to win your share of the prize pool.",
    href: "/games/lottery",
    icon: "\u{1F3B1}",
    accentColor: "gold" as const,
  },
  {
    title: "Baccarat",
    description:
      "Place your bet, draw or stand, and beat the dealer. Closest to 9 wins. Up to 7 players per table.",
    href: "/games/baccarat",
    icon: "\u{1F004}",
    accentColor: "red" as const,
  },
];

export default function LobbyPage() {
  const inBetween = useInBetweenLobby();
  const baccarat = useBaccaratLobby();
  const lottery = useLottery();

  const inBetweenPlayers = new Set(
    inBetween.tables.flatMap((t) => t.players.map((p) => p.toBase58()))
  ).size;
  const baccaratPlayers = new Set(
    baccarat.tables.flatMap((t) => t.players.map((p) => p.toBase58()))
  ).size;

  const inBetweenOpenTables = inBetween.tables.filter(
    (t) => t.state !== TableState.Finished
  ).length;
  const baccaratOpenTables = baccarat.tables.filter(
    (t) => t.state !== BaccaratTableState.Finished
  ).length;

  const games = GAME_CONFIG.map((config, i) => {
    if (i === 0) {
      return {
        ...config,
        stats: [
          { label: "Players Online", value: inBetween.loading ? "—" : String(inBetweenPlayers) },
          { label: "Tables Open", value: inBetween.loading ? "—" : String(inBetweenOpenTables) },
        ],
      };
    }
    if (i === 1) {
      const prizePool =
        lottery.loading || !lottery.currentDraw
          ? "—"
          : `${formatCredits(lottery.currentDraw.prizePool)} credits`;
      const nextDraw =
        lottery.loading || !lottery.currentDraw
          ? "—"
          : timeUntil(lottery.currentDraw.drawTimestamp);
      return {
        ...config,
        stats: [
          { label: "Prize Pool", value: prizePool },
          { label: "Next Draw", value: nextDraw },
        ],
      };
    }
    return {
      ...config,
      stats: [
        { label: "Players Online", value: baccarat.loading ? "—" : String(baccaratPlayers) },
        { label: "Tables Open", value: baccarat.loading ? "—" : String(baccaratOpenTables) },
      ],
    };
  });

  return (
    <div className="min-h-screen bg-bg-dark">
      {/* Header */}
      <header className="border-b border-border bg-bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <Link href="/" className="flex items-center gap-3 transition-opacity hover:opacity-80">
            <span className="text-2xl">🎰</span>
            <h1 className="font-[var(--font-space-grotesk)] text-xl font-bold text-gold-primary">
              Lock Games
            </h1>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/staking"
              className="rounded-lg border border-gold-primary/40 px-2 py-1.5 text-xs font-semibold text-gold-primary transition-colors hover:border-gold-primary hover:bg-gold-primary/10 sm:px-3 sm:text-sm"
            >
              Get Credits
            </Link>
            <WalletButton />
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="border-b border-border bg-gradient-to-b from-bg-card to-bg-dark">
        <div className="mx-auto max-w-5xl px-4 py-8 text-center sm:py-12">
          <h2 className="font-[var(--font-space-grotesk)] text-2xl font-bold text-text-primary sm:text-4xl">
            Lock. Play. Earn.
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-text-muted sm:mt-3 sm:text-base">
            Stake $LOCK to prove your conviction. The longer you lock, the more you earn.
            Every card draw, every lottery number — provably fair on Solana via MagicBlock VRF.
          </p>
        </div>
      </section>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8 space-y-8">
        {/* Onboarding Banner */}
        <Link
          href="/staking"
          className="group block rounded-xl border border-gold-primary/30 bg-gold-primary/5 transition-colors hover:border-gold-primary/60 hover:bg-gold-primary/10 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
        >
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold-primary/15 text-lg">
                🚀
              </span>
              <div>
                <p className="text-sm font-semibold text-text-primary sm:text-base">
                  New here? Get $LOCK → Lock it up → Earn credits → Play.
                </p>
                <p className="mt-0.5 text-xs text-text-muted">
                  Diamond hands get rewarded. Lock longer, earn more. Mint free $LOCK from the faucet.
                </p>
              </div>
            </div>
            <span className="shrink-0 self-end rounded-lg bg-gold-primary px-4 py-2 text-sm font-bold text-bg-dark transition-colors group-hover:bg-gold-light sm:self-center">
              Get Credits →
            </span>
          </div>
        </Link>

        {/* Game Grid */}
        <div>
          <h3 className="mb-6 text-sm font-semibold uppercase tracking-wider text-text-muted">
            Choose a Game
          </h3>
          <div className="grid gap-4 sm:grid-cols-3">
            {games.map((game) => (
              <GameCard key={game.href} {...game} />
            ))}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border py-6 text-center text-xs text-text-muted">
        Built by 0xHao_&nbsp;&middot;&nbsp;Powered by MagicBlock&nbsp;&middot;&nbsp;Social by Tapestry
      </footer>
    </div>
  );
}
