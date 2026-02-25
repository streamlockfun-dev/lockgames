import { PublicKey } from "@solana/web3.js";
import type { Idl } from "@coral-xyz/anchor";
import idlJson from "./in_between.json";

// Re-export the Anchor IDL for use with Program<InBetweenIdl>
export const IDL = idlJson as Idl;

// ---------------------------------------------------------------------------
// In-Between program account types — mirrors the Anchor program
// ---------------------------------------------------------------------------

export enum TableState {
  WaitingForPlayers = "WaitingForPlayers",
  Active = "Active",
  Finished = "Finished",
}

export enum TurnState {
  WaitingForCards = "WaitingForCards",
  CardsDealt = "CardsDealt",
  BetPlaced = "BetPlaced",
  Resolved = "Resolved",
}

export interface Table {
  tableId: bigint;
  players: PublicKey[];
  buyInAmount: bigint; // credits base units
  pot: bigint; // credits base units
  currentTurnIndex: number;
  state: TableState;
  maxPlayers: number;
  bump: number;
  turnCount: number;
  /** Per-player net P&L in base units (positive = winnings, negative = losses) */
  balances: bigint[];
  /** Whether each player has been settled after game ends */
  settled: boolean[];
  /** Unix timestamp (seconds). 0 = unknown (not on-chain). Lobby enriches from Supabase when available. */
  createdAt: number;
}

export interface Turn {
  tableId: bigint;
  player: PublicKey;
  cardOne: number; // 1–13
  cardTwo: number; // 1–13
  cardThree: number | null;
  betAmount: bigint; // credits base units
  state: TurnState;
  bump: number;
}

export type TurnOutcome = "win" | "loss" | "post" | null;

export interface TurnLogEntry {
  player: PublicKey;
  cardOne: number;
  cardTwo: number;
  cardThree: number;
  betAmount: bigint;
  outcome: TurnOutcome;
}

// ---------------------------------------------------------------------------
// PDA derivation
// ---------------------------------------------------------------------------

export function deriveTablePda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("table"), Buffer.from(new BigUint64Array([tableId]).buffer)],
    programId
  );
}

export function deriveTurnPda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [
      Buffer.from("turn"),
      Buffer.from(new BigUint64Array([tableId]).buffer),
    ],
    programId
  );
}

// ---------------------------------------------------------------------------
// Delegation PDA derivation (MagicBlock Ephemeral Rollups)
// ---------------------------------------------------------------------------

const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");

// Seeds used by the #[delegate] macro (from ephemeral-rollups-sdk)
const DELEGATE_BUFFER_TAG = Buffer.from("buffer");
const DELEGATION_RECORD_TAG = Buffer.from("delegation");
const DELEGATION_METADATA_TAG = Buffer.from("delegation-metadata");

/** Derive the delegation buffer PDA for a given account (owned by our program) */
export function deriveDelegateBufferPda(
  account: PublicKey,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATE_BUFFER_TAG, account.toBuffer()],
    programId
  );
}

/** Derive the delegation record PDA for a given account (owned by delegation program) */
export function deriveDelegationRecordPda(
  account: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATION_RECORD_TAG, account.toBuffer()],
    DELEGATION_PROGRAM_ID
  );
}

/** Derive the delegation metadata PDA for a given account (owned by delegation program) */
export function deriveDelegationMetadataPda(
  account: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATION_METADATA_TAG, account.toBuffer()],
    DELEGATION_PROGRAM_ID
  );
}

// ---------------------------------------------------------------------------
// Deserialization
// ---------------------------------------------------------------------------

const ANCHOR_DISC = 8;

export function parseTable(data: Buffer): Table {
  let o = ANCHOR_DISC;

  const tableId = data.readBigUInt64LE(o);
  o += 8;

  // Vec<Pubkey> — 4-byte length prefix then N * 32 bytes
  const playersLen = data.readUInt32LE(o);
  o += 4;
  const players: PublicKey[] = [];
  for (let i = 0; i < playersLen; i++) {
    players.push(new PublicKey(data.subarray(o, o + 32)));
    o += 32;
  }

  const buyInAmount = data.readBigUInt64LE(o);
  o += 8;

  const pot = data.readBigUInt64LE(o);
  o += 8;

  const currentTurnIndex = data.readUInt8(o);
  o += 1;

  const stateIdx = data.readUInt8(o);
  o += 1;
  const states = [TableState.WaitingForPlayers, TableState.Active, TableState.Finished];
  const state = states[stateIdx] ?? TableState.Finished;

  const maxPlayers = data.readUInt8(o);
  o += 1;

  const bump = data.readUInt8(o);
  o += 1;

  const turnCount = data.readUInt32LE(o);
  o += 4;

  // Vec<i64> balances
  const balancesLen = data.readUInt32LE(o);
  o += 4;
  const balances: bigint[] = [];
  for (let i = 0; i < balancesLen; i++) {
    balances.push(data.readBigInt64LE(o));
    o += 8;
  }

  // Vec<bool> settled
  const settledLen = data.readUInt32LE(o);
  o += 4;
  const settled: boolean[] = [];
  for (let i = 0; i < settledLen; i++) {
    settled.push(data.readUInt8(o) !== 0);
    o += 1;
  }

  return { tableId, players, buyInAmount, pot, currentTurnIndex, state, maxPlayers, bump, turnCount, balances, settled, createdAt: 0 };
}

export function parseTurn(data: Buffer): Turn {
  let o = ANCHOR_DISC;

  const tableId = data.readBigUInt64LE(o);
  o += 8;

  const player = new PublicKey(data.subarray(o, o + 32));
  o += 32;

  const cardOne = data.readUInt8(o);
  o += 1;

  const cardTwo = data.readUInt8(o);
  o += 1;

  // Option<u8> — Borsh writes 1 byte for None, 2 bytes for Some(v)
  const hasCardThree = data.readUInt8(o) === 1;
  o += 1;
  const cardThree = hasCardThree ? data.readUInt8(o) : null;
  if (hasCardThree) o += 1;

  const betAmount = data.readBigUInt64LE(o);
  o += 8;

  const stateIdx = data.readUInt8(o);
  o += 1;
  const states = [TurnState.WaitingForCards, TurnState.CardsDealt, TurnState.BetPlaced, TurnState.Resolved];
  const state = states[stateIdx] ?? TurnState.Resolved;

  const bump = data.readUInt8(o);
  o += 1;

  // Option<u8> pair_direction (1=up, 2=down) — only present in new account layout
  if (o + 1 <= data.length) {
    const hasPairDirection = data.readUInt8(o) === 1;
    o += 1;
    if (hasPairDirection) o += 1;
  }

  return { tableId, player, cardOne, cardTwo, cardThree, betAmount, state, bump };
}
