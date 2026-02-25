import { PublicKey } from "@solana/web3.js";
import type { Idl } from "@coral-xyz/anchor";
import idlJson from "./staking.json";

export const STAKING_IDL = idlJson as Idl;

// ---------------------------------------------------------------------------
// Staking program account types
// ---------------------------------------------------------------------------

export interface StakingConfig {
  admin: PublicKey;
  lockMint: PublicKey;
  bump: number;
  lockMintBump: number;
}

export interface UserStake {
  user: PublicKey;
  lockAmount: bigint;
  lockDuration: number;     // hours
  lockedUntil: bigint;      // unix timestamp
  creditedAmount: bigint;   // credits granted (with multiplier)
  withdrawn: boolean;
  bump: number;
}

// ---------------------------------------------------------------------------
// PDA derivation helpers
// ---------------------------------------------------------------------------

/** Config PDA (singleton) */
export function deriveConfigPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    programId
  );
}

/** $LOCK mint PDA (Token-2022 mint created by staking program) */
export function deriveLockMintPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("lock_mint")],
    programId
  );
}

/** $LOCK vault PDA (token account holding staked $LOCK) */
export function deriveLockVaultPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("lock_vault")],
    programId
  );
}

/** User stake PDA — seeds: ["stake", user, stake_id] */
export function deriveUserStakePda(
  user: PublicKey,
  stakeId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("stake"),
      user.toBuffer(),
      Buffer.from(new BigUint64Array([stakeId]).buffer),
    ],
    programId
  );
}

// ---------------------------------------------------------------------------
// Credit multiplier (mirrors on-chain logic)
// ---------------------------------------------------------------------------

/** Calculate credits for a given lock amount and duration (1–72 hours).
 *  Returns credits in same base units as lockAmount. */
export function calculateCredits(lockAmount: bigint, lockHours: number): bigint {
  const hours = BigInt(Math.max(1, Math.min(72, lockHours)));
  const multiplierBps = BigInt(10_000) + (hours - BigInt(1)) * BigInt(5_000) / BigInt(71);
  return lockAmount * multiplierBps / BigInt(10_000);
}

/** Return the multiplier as a float (e.g. 1.0, 1.25, 1.5) */
export function getMultiplier(lockHours: number): number {
  const h = Math.max(1, Math.min(72, lockHours));
  return 1.0 + (h - 1) / 71 * 0.5;
}

// ---------------------------------------------------------------------------
// Deserialization
// ---------------------------------------------------------------------------

const ANCHOR_DISC = 8;

export function parseStakingConfig(data: Buffer): StakingConfig {
  let o = ANCHOR_DISC;

  const admin = new PublicKey(data.subarray(o, o + 32));
  o += 32;

  const lockMint = new PublicKey(data.subarray(o, o + 32));
  o += 32;

  const bump = data.readUInt8(o);
  o += 1;

  const lockMintBump = data.readUInt8(o);

  return { admin, lockMint, bump, lockMintBump };
}

export function parseUserStake(data: Buffer): UserStake {
  let o = ANCHOR_DISC;

  const user = new PublicKey(data.subarray(o, o + 32));
  o += 32;

  const lockAmount = data.readBigUInt64LE(o);
  o += 8;

  const lockDuration = data.readUInt32LE(o);
  o += 4;

  const lockedUntil = data.readBigInt64LE(o);
  o += 8;

  const creditedAmount = data.readBigUInt64LE(o);
  o += 8;

  const withdrawn = data.readUInt8(o) !== 0;
  o += 1;

  const bump = data.readUInt8(o);

  return { user, lockAmount, lockDuration, lockedUntil, creditedAmount, withdrawn, bump };
}
