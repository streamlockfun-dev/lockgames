"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IN_BETWEEN_MAX_PLAYERS, IN_BETWEEN_MIN_BUY_IN_LAMPORTS } from "@/constants";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";

interface CreateTableModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (buyInSol: number, maxPlayers: number) => Promise<bigint | null>;
  creating: boolean;
}

export function CreateTableModal({
  open,
  onClose,
  onCreate,
  creating,
}: CreateTableModalProps) {
  const [buyIn, setBuyIn] = useState("0.1");
  const [maxPlayers, setMaxPlayers] = useState(4);
  const modalRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const handleCreate = useCallback(async () => {
    const sol = parseFloat(buyIn);
    if (isNaN(sol) || sol <= 0) return;
    const result = await onCreate(sol, maxPlayers);
    if (result !== null) onClose();
  }, [buyIn, maxPlayers, onCreate, onClose]);

  // Focus trap + Escape
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const minBuyInSol = IN_BETWEEN_MIN_BUY_IN_LAMPORTS / LAMPORTS_PER_SOL;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true" aria-labelledby="create-table-title">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div ref={modalRef} className="relative z-10 mx-4 w-full max-w-md overscroll-contain rounded-xl border border-border bg-bg-card p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 id="create-table-title" className="font-[var(--font-noto-serif-sc)] text-lg font-bold text-gold-primary">
            Create Table
          </h2>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted hover:bg-bg-surface hover:text-text-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
          >
            &times;
          </button>
        </div>

        <div className="space-y-4">
          {/* Buy-in */}
          <div>
            <label htmlFor="buy-in-input" className="mb-1 block text-sm text-text-muted">
              Buy-in Amount (SOL)
            </label>
            <input
              id="buy-in-input"
              type="number"
              step="0.01"
              min={minBuyInSol}
              value={buyIn}
              onChange={(e) => setBuyIn(e.target.value)}
              className="w-full rounded-lg border border-border bg-bg-surface px-3 py-2 text-text-primary outline-none focus:border-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
            />
            <p className="mt-1 text-xs text-text-muted">
              Minimum: {minBuyInSol} SOL. Each player pays this to join.
            </p>
          </div>

          {/* Max players */}
          <div>
            <label className="mb-1 block text-sm text-text-muted">
              Max Players
            </label>
            <div role="radiogroup" aria-label="Max players" className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <button
                  key={n}
                  onClick={() => setMaxPlayers(n)}
                  disabled={n > IN_BETWEEN_MAX_PLAYERS}
                  role="radio"
                  aria-checked={maxPlayers === n}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg text-sm font-semibold transition-colors ${
                    maxPlayers === n
                      ? "bg-gold-primary text-bg-dark"
                      : "bg-bg-surface text-text-muted hover:text-text-primary"
                  } focus-visible:ring-2 focus-visible:ring-gold-primary`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={handleCreate}
            disabled={creating}
            className="w-full rounded-lg bg-gold-primary py-2.5 font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
          >
            {creating ? "Creating..." : "Create Table"}
          </button>
        </div>
      </div>
    </div>
  );
}
