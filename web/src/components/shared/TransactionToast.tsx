"use client";

import toast from "react-hot-toast";
import { getSolscanTxUrl } from "@/lib/solana";
import { CLUSTER } from "@/constants";

interface TxToastProps {
  signature: string;
  message?: string;
  /** When true, tx ran on Ephemeral Rollup — don't link to Solscan */
  onER?: boolean;
}

function truncateSig(sig: string): string {
  if (sig.length <= 16) return sig;
  return `${sig.slice(0, 8)}...${sig.slice(-8)}`;
}

function CopyButton({ text }: { text: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        toast.success("Copied!", { duration: 1500, id: "copy-sig" });
      }}
      className="ml-1 inline-flex items-center text-xs text-gold-primary/80 hover:text-gold-light"
      title="Copy signature"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" className="h-3 w-3">
        <path d="M5.5 3.5A1.5 1.5 0 0 1 7 2h5.5A1.5 1.5 0 0 1 14 3.5V11a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 11V3.5Z" />
        <path d="M3 5a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 3 14h5.5A1.5 1.5 0 0 0 10 12.5V12H7a2.5 2.5 0 0 1-2.5-2.5V5H3Z" />
      </svg>
    </button>
  );
}

function TxToastContent({ signature, message, onER }: TxToastProps) {
  const url = getSolscanTxUrl(signature, CLUSTER);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{message || "Transaction confirmed"}</span>
      {onER ? (
        <div className="flex items-center gap-1">
          <span className="text-xs text-gold-primary/60">
            ER tx: <span className="font-mono">{truncateSig(signature)}</span>
          </span>
          <CopyButton text={signature} />
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-gold-primary hover:text-gold-light"
          >
            View on Solscan
          </a>
          <CopyButton text={signature} />
        </div>
      )}
    </div>
  );
}

export function showTxSuccess(signature: string, message?: string, onER?: boolean) {
  toast.success(<TxToastContent signature={signature} message={message} onER={onER} />);
}

export function showTxError(error: unknown) {
  const msg =
    error instanceof Error ? error.message : "Transaction failed";
  toast.error(msg, { duration: 5000 });
}
