"use client";

import { useEffect, useRef, type ReactNode } from "react";

interface RulesModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

export function RulesModal({ open, onClose, title, children }: RulesModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Close on Escape key + focus trap
  useEffect(() => {
    if (!open) return;

    // Focus the close button on open
    closeRef.current?.focus();

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      // Focus trap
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

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true" aria-labelledby="rules-modal-title">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div ref={modalRef} className="relative z-10 mx-4 max-h-[80vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-border bg-bg-card p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="rules-modal-title" className="font-[var(--font-space-grotesk)] text-xl font-bold text-gold-primary">
            {title}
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
        <div className="text-sm leading-relaxed text-text-primary">
          {children}
        </div>
      </div>
    </div>
  );
}
