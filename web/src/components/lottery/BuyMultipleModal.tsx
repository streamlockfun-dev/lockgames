"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NumberGrid } from "@/components/lottery/NumberGrid";
import {
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOTTERY_TICKET_PRICE_LAMPORTS,
} from "@/constants";
import { lamportsToSol } from "@/lib/solana";

const MAX_TICKETS = 50;

interface TicketEntry {
  id: number;
  numbers: number[];
  expanded: boolean;
}

interface BuyMultipleModalProps {
  open: boolean;
  onClose: () => void;
  onBuy: (tickets: number[][]) => Promise<void>;
  buying: boolean;
  disabled: boolean;
}

let nextId = 1;

function generateQuickPick(): number[] {
  const nums = new Set<number>();
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  let idx = 0;
  while (nums.size < LOTTERY_NUMBERS_COUNT && idx < arr.length) {
    const n = (arr[idx] % LOTTERY_MAX_NUMBER) + 1;
    nums.add(n);
    idx++;
  }
  while (nums.size < LOTTERY_NUMBERS_COUNT) {
    nums.add(Math.floor(Math.random() * LOTTERY_MAX_NUMBER) + 1);
  }
  return Array.from(nums).sort((a, b) => a - b);
}

export function BuyMultipleModal({
  open,
  onClose,
  onBuy,
  buying,
  disabled,
}: BuyMultipleModalProps) {
  const [tickets, setTickets] = useState<TicketEntry[]>([]);
  const modalRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Reset when opening
  useEffect(() => {
    if (open) {
      nextId = 1;
      setTickets([]);
      closeRef.current?.focus();
    }
  }, [open]);

  // Escape + focus trap
  useEffect(() => {
    if (!open) return;

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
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

  const addTicket = useCallback((expanded: boolean) => {
    setTickets((prev) => {
      if (prev.length >= MAX_TICKETS) return prev;
      const collapsed = prev.map((t) => ({ ...t, expanded: false }));
      return [...collapsed, { id: nextId++, numbers: [], expanded }];
    });
  }, []);

  const addQuickPickBatch = useCallback((count: number) => {
    setTickets((prev) => {
      const remaining = MAX_TICKETS - prev.length;
      const toAdd = Math.min(count, remaining);
      if (toAdd <= 0) return prev;
      const collapsed = prev.map((t) => ({ ...t, expanded: false }));
      const newTickets: TicketEntry[] = Array.from({ length: toAdd }, () => ({
        id: nextId++,
        numbers: generateQuickPick(),
        expanded: false,
      }));
      return [...collapsed, ...newTickets];
    });
  }, []);

  const removeTicket = useCallback((id: number) => {
    setTickets((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toggleExpand = useCallback((id: number) => {
    setTickets((prev) =>
      prev.map((t) =>
        t.id === id
          ? { ...t, expanded: !t.expanded }
          : { ...t, expanded: false }
      )
    );
  }, []);

  const quickPickSingle = useCallback((id: number) => {
    setTickets((prev) =>
      prev.map((t) =>
        t.id === id ? { ...t, numbers: generateQuickPick(), expanded: false } : t
      )
    );
  }, []);

  const handleToggleNumber = useCallback((ticketId: number, num: number) => {
    setTickets((prev) =>
      prev.map((t) => {
        if (t.id !== ticketId) return t;
        if (t.numbers.includes(num)) {
          return { ...t, numbers: t.numbers.filter((n) => n !== num) };
        }
        if (t.numbers.length >= LOTTERY_NUMBERS_COUNT) return t;
        return { ...t, numbers: [...t.numbers, num] };
      })
    );
  }, []);

  const handleDone = useCallback((id: number) => {
    setTickets((prev) =>
      prev.map((t) => (t.id === id ? { ...t, expanded: false } : t))
    );
  }, []);

  const completeTickets = tickets.filter(
    (t) => t.numbers.length === LOTTERY_NUMBERS_COUNT
  );
  const totalCost = completeTickets.length * LOTTERY_TICKET_PRICE_LAMPORTS;
  const canBuy = completeTickets.length > 0 && completeTickets.length === tickets.length && !buying && !disabled;

  const handleBuyAll = useCallback(async () => {
    const allNumbers = tickets.map((t) =>
      [...t.numbers].sort((a, b) => a - b)
    );
    await onBuy(allNumbers);
  }, [tickets, onBuy]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="buy-multiple-title"
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div
        ref={modalRef}
        className="relative z-10 mx-4 flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-border bg-bg-card shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border p-4 sm:p-6">
          <h2
            id="buy-multiple-title"
            className="font-[var(--font-noto-serif-sc)] text-lg font-bold text-gold-primary sm:text-xl"
          >
            Buy Multiple Tickets
          </h2>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary focus-visible:ring-2 focus-visible:ring-gold-primary"
          >
            &times;
          </button>
        </div>

        {/* Preset buttons */}
        <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3 sm:px-6">
          <button
            onClick={() => addQuickPickBatch(5)}
            disabled={tickets.length >= MAX_TICKETS || buying}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-primary transition-colors hover:border-gold-primary hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-sm"
          >
            Quick Pick 5
          </button>
          <button
            onClick={() => addQuickPickBatch(10)}
            disabled={tickets.length >= MAX_TICKETS || buying}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-primary transition-colors hover:border-gold-primary hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-sm"
          >
            Quick Pick 10
          </button>
          <button
            onClick={() => addTicket(true)}
            disabled={tickets.length >= MAX_TICKETS || buying}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-text-primary transition-colors hover:border-gold-primary hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-sm"
          >
            + Add Ticket
          </button>
          {tickets.length > 0 && (
            <span className="ml-auto self-center text-xs text-text-muted">
              {tickets.length}/{MAX_TICKETS}
            </span>
          )}
        </div>

        {/* Ticket list */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6 [scrollbar-color:var(--color-text-muted)_transparent] [scrollbar-width:thin]">
          {tickets.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <p className="text-sm text-text-muted">
                No tickets yet. Use Quick Pick or add a ticket to get started.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {tickets.map((ticket, idx) => {
                const isComplete =
                  ticket.numbers.length === LOTTERY_NUMBERS_COUNT;
                return (
                  <div
                    key={ticket.id}
                    className="rounded-lg border border-border bg-bg-surface p-3"
                  >
                    {/* Row header */}
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-text-primary sm:text-sm">
                        Ticket #{idx + 1}
                      </span>

                      {/* Number pills (when complete & collapsed) */}
                      {isComplete && !ticket.expanded && (
                        <div className="flex gap-1">
                          {[...ticket.numbers]
                            .sort((a, b) => a - b)
                            .map((n) => (
                              <span
                                key={n}
                                className="flex h-6 w-6 items-center justify-center rounded bg-gold-primary text-[10px] font-bold text-bg-dark sm:h-7 sm:w-7 sm:text-xs"
                              >
                                {n}
                              </span>
                            ))}
                        </div>
                      )}

                      {/* Incomplete & collapsed hint */}
                      {!isComplete && !ticket.expanded && (
                        <span className="text-xs text-text-muted">
                          Pick {LOTTERY_NUMBERS_COUNT - ticket.numbers.length}{" "}
                          more
                        </span>
                      )}

                      <div className="ml-auto flex items-center gap-1">
                        {!ticket.expanded && (
                          <button
                            onClick={() => quickPickSingle(ticket.id)}
                            disabled={buying}
                            className="rounded px-2 py-1 text-[10px] font-medium text-text-muted transition-colors hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-xs"
                          >
                            Quick Pick
                          </button>
                        )}
                        {!ticket.expanded && !isComplete && (
                          <button
                            onClick={() => toggleExpand(ticket.id)}
                            disabled={buying}
                            className="rounded px-2 py-1 text-[10px] font-medium text-text-muted transition-colors hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-xs"
                          >
                            Expand
                          </button>
                        )}
                        {!ticket.expanded && isComplete && (
                          <button
                            onClick={() => toggleExpand(ticket.id)}
                            disabled={buying}
                            className="rounded px-2 py-1 text-[10px] font-medium text-text-muted transition-colors hover:text-gold-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-xs"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          onClick={() => removeTicket(ticket.id)}
                          disabled={buying}
                          aria-label={`Remove ticket ${idx + 1}`}
                          className="rounded px-1.5 py-1 text-xs text-text-muted transition-colors hover:text-red-primary disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary"
                        >
                          &times;
                        </button>
                      </div>
                    </div>

                    {/* Expanded: NumberGrid */}
                    {ticket.expanded && (
                      <div className="mt-3">
                        <NumberGrid
                          selected={ticket.numbers}
                          onToggle={(num) =>
                            handleToggleNumber(ticket.id, num)
                          }
                          disabled={buying}
                        />
                        <div className="mt-3 flex items-center justify-between">
                          <span className="text-xs text-text-muted">
                            {ticket.numbers.length}/{LOTTERY_NUMBERS_COUNT}{" "}
                            selected
                          </span>
                          <button
                            onClick={() => handleDone(ticket.id)}
                            disabled={!isComplete}
                            className="rounded-lg bg-gold-primary px-4 py-1.5 text-xs font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary sm:text-sm"
                          >
                            Done
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border px-4 py-4 sm:px-6">
          <span className="text-xs text-text-muted sm:text-sm">
            {tickets.length} ticket{tickets.length !== 1 ? "s" : ""}
            {tickets.length > 0 && (
              <> &middot; {lamportsToSol(totalCost)} SOL total</>
            )}
          </span>
          <button
            onClick={handleBuyAll}
            disabled={!canBuy}
            className="rounded-lg bg-gold-primary px-5 py-2.5 text-sm font-bold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-gold-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-card"
          >
            {buying ? "Purchasing..." : "Buy All Tickets"}
          </button>
        </div>
      </div>
    </div>
  );
}
