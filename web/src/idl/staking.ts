import { PublicKey } from "@solana/web3.js";

// ---------------------------------------------------------------------------
// Staking program account types
// ---------------------------------------------------------------------------

export interface StakingConfig {
  admin: PublicKey;
  lockMint: PublicKey;
  gameMint: PublicKey;
  bump: number;
  gameMintBump: number;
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

/** $GAME mint PDA (Token-2022 mint created by staking program) */
export function deriveGameMintPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("game_mint")],
    programId
  );
}

/** $LOCK vault PDA (token account holding deposited $LOCK) */
export function deriveLockVaultPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("lock_vault")],
    programId
  );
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

  const gameMint = new PublicKey(data.subarray(o, o + 32));
  o += 32;

  const bump = data.readUInt8(o);
  o += 1;

  const gameMintBump = data.readUInt8(o);

  return { admin, lockMint, gameMint, bump, gameMintBump };
}
