"use client";

import Link from "next/link";
import { WalletButton } from "@/components/shared/WalletButton";

export default function BaccaratPage() {
  return (
    <div className="min-h-screen bg-bg-dark">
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
            <span className="text-2xl">{"\u{1F004}"}</span>
            <h1 className="font-[var(--font-noto-serif-sc)] text-xl font-bold text-text-primary">
              Baccarat CNY
            </h1>
          </div>
          <WalletButton />
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-12 text-center">
        <div className="rounded-xl border border-border bg-bg-card p-12">
          <p className="text-lg text-text-muted">
            Baccarat tables coming in Phase 4
          </p>
          <p className="mt-2 text-sm text-text-muted">
            Social baccarat with rotating Banker, TEE-hidden hands, and pair bonuses
          </p>
        </div>
      </main>
    </div>
  );
}
