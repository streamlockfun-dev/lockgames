import { PublicKey } from "@solana/web3.js";

export const CLUSTER =
  (process.env.NEXT_PUBLIC_CLUSTER as "devnet" | "mainnet-beta") || "devnet";

export const RPC_ENDPOINT =
  process.env.NEXT_PUBLIC_RPC_ENDPOINT ||
  "https://api.devnet.solana.com";

// Program IDs (to be set after deployment)
export const IN_BETWEEN_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_IN_BETWEEN_PROGRAM_ID ||
    "11111111111111111111111111111111"
);

export const LOTTERY_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_LOTTERY_PROGRAM_ID ||
    "11111111111111111111111111111111"
);

export const BACCARAT_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_BACCARAT_PROGRAM_ID ||
    "9Yumkq4NrNGSfwukS37P9tbrvDFfEvUTRG1CjCk9BEbs"
);

// MagicBlock Delegation Program
export const DELEGATION_PROGRAM_ID = new PublicKey(
  "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
);

// MagicBlock Permission Program (PER)
export const PERMISSION_PROGRAM_ID = new PublicKey(
  "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1"
);

// Ephemeral Rollup Validators
export const ER_VALIDATORS = {
  mainnet: {
    asia: {
      endpoint: "https://as.magicblock.app",
      wsEndpoint: "wss://as.magicblock.app",
      pubkey: new PublicKey("MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57"),
    },
    eu: {
      endpoint: "https://eu.magicblock.app",
      wsEndpoint: "wss://eu.magicblock.app",
      pubkey: new PublicKey("MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e"),
    },
    us: {
      endpoint: "https://us.magicblock.app",
      wsEndpoint: "wss://us.magicblock.app",
      pubkey: new PublicKey("MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd"),
    },
  },
  devnet: {
    asia: {
      endpoint: "https://devnet-as.magicblock.app",
      wsEndpoint: "wss://devnet-as.magicblock.app",
      pubkey: new PublicKey("MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57"),
    },
    eu: {
      endpoint: "https://devnet-eu.magicblock.app",
      wsEndpoint: "wss://devnet-eu.magicblock.app",
      pubkey: new PublicKey("MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e"),
    },
    us: {
      endpoint: "https://devnet-us.magicblock.app",
      wsEndpoint: "wss://devnet-us.magicblock.app",
      pubkey: new PublicKey("MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd"),
    },
  },
  tee: {
    endpoint: "https://tee.magicblock.app",
    wsEndpoint: "wss://tee.magicblock.app",
    pubkey: new PublicKey("FnE6VJT5QNZdedZPnCoLsARgBwoE6DeJNjBs2H1gySXA"),
  },
} as const;

export const ER_REGION =
  (process.env.NEXT_PUBLIC_ER_REGION as "asia" | "eu" | "us") || "us";

// Get the active ER validator based on cluster + region
export function getErValidator() {
  const validators =
    CLUSTER === "mainnet-beta"
      ? ER_VALIDATORS.mainnet
      : ER_VALIDATORS.devnet;
  return validators[ER_REGION];
}

// Lottery constants
export const LOTTERY_TICKET_PRICE_LAMPORTS = 10_000_000; // 0.01 SOL
export const LOTTERY_NUMBERS_COUNT = 6;
export const LOTTERY_MAX_NUMBER = 49;
export const LOTTERY_DRAW_INTERVAL_SECONDS = 5 * 60; // 5 minutes
export const LOTTERY_CLAIM_WINDOW_SECONDS = 72 * 60 * 60; // 72 hours

// In-Between constants
export const IN_BETWEEN_MAX_PLAYERS = 8;
export const IN_BETWEEN_MIN_BUY_IN_LAMPORTS = 100_000_000; // 0.1 SOL
export const IN_BETWEEN_TURN_TIMEOUT_SECONDS = 60;
export const IN_BETWEEN_SKIP_FEE_LAMPORTS = 10_000_000; // 0.01 SOL

// Baccarat constants
export const BACCARAT_MAX_PLAYERS = 7;
export const BACCARAT_DECISION_TIMEOUT_SECONDS = 30;
export const BACCARAT_EMERGENCY_TIMEOUT_SECONDS = 300; // 5 minutes
export const BACCARAT_MIN_BET_LAMPORTS = 10_000_000; // 0.01 SOL
export const BACCARAT_DEFAULT_MAX_BET_LAMPORTS = 1_000_000_000; // 1 SOL
export const BACCARAT_DEALER_DRAW_THRESHOLD = 5; // dealer draws if score < 5
