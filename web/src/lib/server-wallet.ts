import { Connection, Keypair } from "@solana/web3.js";
import { RPC_ENDPOINT } from "@/constants";

/** Shared devnet connection for API routes */
export function getConnection(): Connection {
  return new Connection(RPC_ENDPOINT, "confirmed");
}

/** Load the faucet payer keypair from env (base58 JSON array) */
export function getFaucetPayer(): Keypair {
  const secret = process.env.FAUCET_PAYER_SECRET;
  if (!secret) {
    throw new Error("FAUCET_PAYER_SECRET not configured");
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret)));
}
