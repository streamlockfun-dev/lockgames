"use client";

import { PublicKey } from "@solana/web3.js";
import { LOCK_TOKEN_DECIMALS } from "@/constants";
import { BaccaratTable, BaccaratTableState } from "@/idl/baccarat";
import { truncatePubkey, timeAgo } from "@/lib/solana";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;

interface TableLobbyProps {
  tables: BaccaratTable[];
  onJoin: (tableId: bigint) => void;
  onSelect: (tableId: bigint) => void;
  joining: boolean;
  walletPubkey?: PublicKey | null;
  /** When provided, used as the empty state message (e.g. "No archived tables.") */
  emptyMessage?: string;
}

export function TableLobby({
  tables,
  onJoin,
  onSelect,
  joining,
  walletPubkey,
  emptyMessage,
}: TableLobbyProps) {
  if (tables.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-bg-card p-12 text-center">
        <p className="text-text-muted">{emptyMessage ?? "No open tables. Create one to start!"}</p>
      </div>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {tables.map((table) => {
        const isWaiting = table.state === BaccaratTableState.WaitingForPlayers;
        const isActive = table.state === BaccaratTableState.Active;
        const isFinished = table.state === BaccaratTableState.Finished;
        const isFull = table.players.length >= table.maxPlayers;
        const isAlreadyIn = walletPubkey
          ? table.players.some((p) => p.equals(walletPubkey))
          : false;

        return (
          <div
            key={table.tableId.toString()}
            className={`rounded-xl border p-4 transition-[border-color,background-color] ${
              isFinished
                ? "border-border bg-bg-card opacity-90"
                : isActive
                  ? "border-gold-primary/50 bg-gold-primary/5"
                  : "border-border bg-bg-card"
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="font-mono text-sm font-bold text-text-primary">
                  Table #{table.tableId.toString()}
                </h3>
                <span
                  className={`mt-0.5 inline-block text-xs font-medium ${
                    isFinished
                      ? "text-text-muted"
                      : isActive
                        ? "text-gold-primary"
                        : isWaiting
                          ? "text-green-win"
                          : "text-text-muted"
                  }`}
                >
                  {table.state}
                </span>
              </div>
              <div className="text-right">
                <p className="font-mono text-lg font-bold text-gold-primary">
                  {(Number(table.buyInAmount) / CREDIT_UNIT).toFixed(2)}
                </p>
                <p className="text-xs text-text-muted">buy-in (credits)</p>
              </div>
            </div>

            <div className="mb-3 flex items-center justify-between text-xs text-text-muted">
              <span>
                {table.players.length}/{table.maxPlayers} players
              </span>
              <span>
                Pot: {(Number(table.pot) / CREDIT_UNIT).toFixed(2)}
              </span>
              {table.createdAt > 0 && (
                <time dateTime={new Date(table.createdAt * 1000).toISOString()}>
                  {timeAgo(table.createdAt)}
                </time>
              )}
            </div>

            <div className="mb-3 flex flex-wrap gap-1">
              {table.players.map((p, i) => (
                <span
                  key={`${table.tableId}-${i}-${p.toBase58()}`}
                  className="rounded bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] text-text-muted"
                >
                  {truncatePubkey(p.toBase58())}
                </span>
              ))}
            </div>

            <div className="flex gap-2">
              {isFinished && (
                <button
                  onClick={() => onSelect(table.tableId)}
                  className="flex-1 rounded-lg border border-border py-2 text-sm font-medium text-text-muted transition-colors hover:border-gold-primary/60 hover:text-gold-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
                >
                  View
                </button>
              )}
              {isWaiting && isAlreadyIn && (
                <button
                  onClick={() => onSelect(table.tableId)}
                  className="flex-1 rounded-lg bg-gold-primary py-2 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                >
                  Continue
                </button>
              )}
              {isWaiting && !isAlreadyIn && !isFull && (
                <button
                  onClick={() => onJoin(table.tableId)}
                  disabled={joining}
                  className="flex-1 rounded-lg bg-gold-primary py-2 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-dark"
                >
                  {joining ? "Joining..." : "Join Table"}
                </button>
              )}
              {isActive && (
                <button
                  onClick={() => onSelect(table.tableId)}
                  className="flex-1 rounded-lg border border-gold-primary py-2 text-sm font-bold text-gold-primary transition-colors hover:bg-gold-primary/10 focus-visible:ring-2 focus-visible:ring-gold-primary"
                >
                  {isAlreadyIn ? "Continue" : "Watch / Play"}
                </button>
              )}
              {isWaiting && !isAlreadyIn && isFull && (
                <button
                  onClick={() => onSelect(table.tableId)}
                  className="flex-1 rounded-lg border border-border py-2 text-sm text-text-muted focus-visible:ring-2 focus-visible:ring-gold-primary"
                >
                  Full — Watch
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
