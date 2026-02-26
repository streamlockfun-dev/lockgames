import { PublicKey } from "@solana/web3.js";

export const CLUSTER =
  (process.env.NEXT_PUBLIC_CLUSTER as "devnet" | "mainnet-beta") || "devnet";

export const RPC_ENDPOINT =
  process.env.NEXT_PUBLIC_RPC_ENDPOINT ||
  "https://api.devnet.solana.com";

// Program IDs (update after redeploying)
export const IN_BETWEEN_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_IN_BETWEEN_PROGRAM_ID ||
    "BUodsWCkQ5dvA9FJMcbMh1Ch5c5eZ6Utr23SoTei5o31"
);

export const LOTTERY_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_LOTTERY_PROGRAM_ID ||
    "EGcSm7UMv723722XWjQNekyqnBkzSAfwnKCMmnib7zvH"
);

export const STAKING_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_STAKING_PROGRAM_ID ||
    "YZshQ49EcyisAsGJ5hWpqSW6q62LzvyybTrwcMN5WcC"
);

// $LOCK token mint (created by the staking program, Token-2022)
// Derived from staking program PDA: seeds = ["lock_mint"]
export const LOCK_MINT = new PublicKey(
  process.env.NEXT_PUBLIC_LOCK_MINT ||
    "11111111111111111111111111111111"
);

// Token-2022 program
export const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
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

export function getErValidator() {
  const validators =
    CLUSTER === "mainnet-beta"
      ? ER_VALIDATORS.mainnet
      : ER_VALIDATORS.devnet;
  return validators[ER_REGION];
}

// Lottery constants (in credits — 1 credit = 1 base unit of $LOCK = 10^-9)
export const LOTTERY_TICKET_PRICE = 10_000_000_000; // 10 credits
export const LOTTERY_NUMBERS_COUNT = 6;
export const LOTTERY_MAX_NUMBER = 49;
export const LOTTERY_DRAW_INTERVAL_SECONDS = 5 * 60; // 5 minutes
export const LOTTERY_CLAIM_WINDOW_SECONDS = 72 * 60 * 60; // 72 hours

// In-Between constants (in credits)
export const IN_BETWEEN_MAX_PLAYERS = 8;
export const IN_BETWEEN_MIN_BUY_IN = 10_000_000_000; // 10 credits
export const IN_BETWEEN_TURN_TIMEOUT_SECONDS = 60;
export const IN_BETWEEN_SKIP_FEE = 100_000_000; // 0.1 credits

// Baccarat constants (in credits)
export const BACCARAT_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_BACCARAT_PROGRAM_ID ||
    "AFmWzwWCUKECKbA8cc8U51RwetfLkZNhE5tPjJJGLsBG"
);
export const BACCARAT_MAX_PLAYERS = 7;
export const BACCARAT_MIN_BUY_IN = 10_000_000_000; // 10 credits

// Display decimals for $LOCK token (9 decimals like SOL)
export const LOCK_TOKEN_DECIMALS = 9;

// Feature flags
export const BACCARAT_USE_PER = process.env.NEXT_PUBLIC_BACCARAT_USE_PER === "true";

