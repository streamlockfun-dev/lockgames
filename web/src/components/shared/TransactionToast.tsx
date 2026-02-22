"use client";

import toast from "react-hot-toast";
import { getSolscanTxUrl } from "@/lib/solana";
import { CLUSTER } from "@/constants";

interface TxToastProps {
  signature: string;
  message?: string;
}

function TxToastContent({ signature, message }: TxToastProps) {
  const url = getSolscanTxUrl(signature, CLUSTER);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{message || "Transaction confirmed"}</span>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-xs text-gold-primary hover:text-gold-light"
      >
        View on Solscan
      </a>
    </div>
  );
}

export function showTxSuccess(signature: string, message?: string) {
  toast.success(<TxToastContent signature={signature} message={message} />);
}

export function showTxError(error: unknown) {
  const msg =
    error instanceof Error ? error.message : "Transaction failed";
  toast.error(msg, { duration: 5000 });
}
