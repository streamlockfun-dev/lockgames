"use client";

import { WalletButton } from "@/components/shared/WalletButton";
import { GameCard } from "@/components/shared/GameCard";

const GAMES = [
  {
    title: "In-Between",
    description:
      "Multiplayer card game — bet on whether a third card falls between two dealt cards. Join a table, build the pot, and test your luck.",
    href: "/games/in-between",
    icon: "\u{1F0CF}",
    accentColor: "red" as const,
    stats: [
      { label: "Players Online", value: "—" },
      { label: "Tables Open", value: "—" },
    ],
  },
  {
    title: "TOTO Lottery",
    description:
      "Daily lottery — pick 6 numbers from 1–49. Provably fair VRF draw every day. Match numbers to win from the prize pool.",
    href: "/games/lottery",
    icon: "\u{1F3B1}",
    accentColor: "gold" as const,
    stats: [
      { label: "Prize Pool", value: "—" },
      { label: "Next Draw", value: "—" },
    ],
  },
  {
    title: "Baccarat CNY",
    description:
      "Social baccarat with rotating Banker. Bet on Player, Banker, or Tie. Hidden hands revealed via TEE. Pair bonuses and Natural 9 payouts.",
    href: "/games/baccarat",
    icon: "\u{1F004}",
    accentColor: "red" as const,
    stats: [
      { label: "Tables Open", value: "—" },
      { label: "Top Streak", value: "—" },
    ],
  },
];

export default function LobbyPage() {
  return (
    <div className="min-h-screen bg-bg-dark">
      {/* Header */}
      <header className="border-b border-border bg-bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">🎰</span>
            <h1 className="font-[var(--font-noto-serif-sc)] text-xl font-bold text-gold-primary">
              Lock Games
            </h1>
          </div>
          <WalletButton />
        </div>
      </header>

      {/* Hero */}
      <section className="border-b border-border bg-gradient-to-b from-bg-card to-bg-dark">
        <div className="mx-auto max-w-5xl px-4 py-8 text-center sm:py-12">
          <h2 className="font-[var(--font-noto-serif-sc)] text-2xl font-bold text-text-primary sm:text-4xl">
            Top CNY Games
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-text-muted sm:mt-3 sm:text-base">
            Provably fair games on Solana. Every card draw, every lottery number
            — verified on-chain with MagicBlock VRF. Zero-fee gameplay via
            Ephemeral Rollups.
          </p>
        </div>
      </section>

      {/* Game Grid */}
      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8">
        <h3 className="mb-6 text-sm font-semibold uppercase tracking-wider text-text-muted">
          Choose a Game
        </h3>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {GAMES.map((game) => (
            <GameCard key={game.href} {...game} />
          ))}
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border py-6 text-center text-xs text-text-muted">
        Built by 0xHao_&nbsp;&middot;&nbsp;Powered by MagicBlock
      </footer>
    </div>
  );
}
