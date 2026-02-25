import { PublicKey } from "@solana/web3.js";

// ---------------------------------------------------------------------------
// Lottery program account types — mirrors the Anchor program structures
// ---------------------------------------------------------------------------

export enum DrawPhase {
  Open = "Open",
  Drawing = "Drawing",
  Claiming = "Claiming",
  Closed = "Closed",
}

export interface DrawState {
  drawId: bigint;
  drawTimestamp: number; // Unix seconds
  ticketCount: bigint;
  prizePool: bigint; // credits base units
  winningNumbers: number[] | null; // [n1..n6, bonus] — 7 numbers, null before draw
  state: DrawPhase;
  bump: number;
}

export interface Ticket {
  drawId: bigint;
  owner: PublicKey;
  numbers: number[]; // 6 numbers, sorted, 1–49
  claimed: boolean;
  bump: number;
}

// ---------------------------------------------------------------------------
// PDA derivation helpers
// ---------------------------------------------------------------------------

export function deriveDrawStatePda(
  drawId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("draw"),
      Buffer.from(new BigUint64Array([drawId]).buffer),
    ],
    programId
  );
}

export function deriveTicketPda(
  drawId: bigint,
  ticketIndex: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("ticket"),
      Buffer.from(new BigUint64Array([drawId]).buffer),
      Buffer.from(new BigUint64Array([ticketIndex]).buffer),
    ],
    programId
  );
}

/** Vault config PDA */
export function deriveVaultConfigPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault_config")],
    programId
  );
}

/** Vault authority PDA — signs transfers from all vaults */
export function deriveVaultAuthorityPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault_authority")],
    programId
  );
}

/** Pool vault token account PDA */
export function derivePoolVaultPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_vault")],
    programId
  );
}

/** Treasury vault token account PDA */
export function deriveTreasuryVaultPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("treasury_vault")],
    programId
  );
}

/** Reserve vault token account PDA */
export function deriveReserveVaultPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("reserve_vault")],
    programId
  );
}

/** @deprecated Use derivePoolVaultPda instead */
export function deriveTreasuryPda(programId: PublicKey): [PublicKey, number] {
  return deriveTreasuryVaultPda(programId);
}

/** @deprecated Use deriveReserveVaultPda instead */
export function deriveReservePda(programId: PublicKey): [PublicKey, number] {
  return deriveReserveVaultPda(programId);
}

/** Program identity PDA — used by VRF */
export function deriveProgramIdentityPda(
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("identity")],
    programId
  );
}

// ---------------------------------------------------------------------------
// Deserialization helpers (Anchor discriminator + borsh)
// ---------------------------------------------------------------------------

const ANCHOR_DISCRIMINATOR_LEN = 8;

/** Parse a DrawState from raw account data (Anchor borsh-serialized). */
export function parseDrawState(data: Buffer): DrawState {
  let offset = ANCHOR_DISCRIMINATOR_LEN;

  const drawId = data.readBigUInt64LE(offset);
  offset += 8;

  const drawTimestamp = Number(data.readBigInt64LE(offset));
  offset += 8;

  const ticketCount = data.readBigUInt64LE(offset);
  offset += 8;

  const prizePool = data.readBigUInt64LE(offset);
  offset += 8;

  // Option<[u8; 7]> — 1 byte tag + 7 bytes
  const hasWinning = data.readUInt8(offset) === 1;
  offset += 1;
  let winningNumbers: number[] | null = null;
  if (hasWinning) {
    winningNumbers = Array.from(data.subarray(offset, offset + 7));
    offset += 7;
  } else {
    offset += 7;
  }

  // DrawPhase enum — 1 byte
  const phaseIdx = data.readUInt8(offset);
  offset += 1;
  const phases = [DrawPhase.Open, DrawPhase.Drawing, DrawPhase.Claiming, DrawPhase.Closed];
  const state = phases[phaseIdx] ?? DrawPhase.Closed;

  const bump = data.readUInt8(offset);

  return { drawId, drawTimestamp, ticketCount, prizePool, winningNumbers, state, bump };
}

/** Parse a Ticket from raw account data. */
export function parseTicket(data: Buffer): Ticket {
  let offset = ANCHOR_DISCRIMINATOR_LEN;

  const drawId = data.readBigUInt64LE(offset);
  offset += 8;

  const owner = new PublicKey(data.subarray(offset, offset + 32));
  offset += 32;

  const numbers = Array.from(data.subarray(offset, offset + 6));
  offset += 6;

  const claimed = data.readUInt8(offset) === 1;
  offset += 1;

  const bump = data.readUInt8(offset);

  return { drawId, owner, numbers, claimed, bump };
}
