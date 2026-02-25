import { Connection } from "@solana/web3.js";
import { RPC_ENDPOINT, getErValidator, LOCK_TOKEN_DECIMALS, GAME_TOKEN_DECIMALS } from "@/constants";

// Base layer connection (Solana mainnet/devnet)
let _baseConnection: Connection | null = null;
export function getBaseConnection(): Connection {
  if (!_baseConnection) {
    _baseConnection = new Connection(RPC_ENDPOINT, "confirmed");
  }
  return _baseConnection;
}

// Ephemeral Rollup connection (MagicBlock ER validator)
let _erConnection: Connection | null = null;
export function getErConnection(): Connection {
  if (!_erConnection) {
    const validator = getErValidator();
    _erConnection = new Connection(validator.endpoint, {
      wsEndpoint: validator.wsEndpoint,
      commitment: "confirmed",
    });
  }
  return _erConnection;
}

// Format credit base units to human-readable amount
export function formatCredits(baseUnits: number | bigint, decimals = 2): string {
  const divisor = 10 ** LOCK_TOKEN_DECIMALS;
  const value = Number(baseUnits) / divisor;
  return value.toFixed(decimals);
}

/** @deprecated Use formatCredits instead */
export const formatGameTokens = formatCredits;

// Format credits for display with label
export function formatCreditsDisplay(baseUnits: number | bigint, decimals = 2): string {
  return `${formatCredits(baseUnits, decimals)} credits`;
}

/** @deprecated Use formatCreditsDisplay instead */
export function formatGameDisplay(baseUnits: number | bigint, decimals = 2): string {
  return formatCreditsDisplay(baseUnits, decimals);
}

// Truncate a public key for display: "Ab12...Yz89"
export function truncatePubkey(pubkey: string, chars = 4): string {
  if (pubkey.length <= chars * 2 + 3) return pubkey;
  return `${pubkey.slice(0, chars)}...${pubkey.slice(-chars)}`;
}

// Get Solscan URL for a transaction
export function getSolscanTxUrl(
  signature: string,
  cluster: "devnet" | "mainnet-beta" = "devnet"
): string {
  const base = "https://solscan.io/tx";
  const clusterParam = cluster === "devnet" ? "?cluster=devnet" : "";
  return `${base}/${signature}${clusterParam}`;
}

// Format a unix timestamp as relative time (e.g. "2m ago", "1h ago")
export function timeAgo(unixSeconds: number): string {
  const diff = Math.floor(Date.now() / 1000) - unixSeconds;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

// Get Solscan URL for an account
export function getSolscanAccountUrl(
  address: string,
  cluster: "devnet" | "mainnet-beta" = "devnet"
): string {
  const base = "https://solscan.io/account";
  const clusterParam = cluster === "devnet" ? "?cluster=devnet" : "";
  return `${base}/${address}${clusterParam}`;
}
