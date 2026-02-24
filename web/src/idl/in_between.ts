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
  buyInAmount: bigint; // $GAME base units
  pot: bigint; // $GAME base units
  currentTurnIndex: number;
  state: TableState;
  maxPlayers: number;
  bump: number;
  turnCount: number;
  createdAt: number; // unix timestamp (seconds) — client-side, not on-chain
}

export interface Turn {
  tableId: bigint;
  player: PublicKey;
  cardOne: number; // 1–13
  cardTwo: number; // 1–13
  cardThree: number | null;
  betAmount: bigint; // $GAME base units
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

/** Escrow vault token account PDA (holds $GAME tokens) */
export function deriveEscrowVaultPda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("escrow_vault"), Buffer.from(new BigUint64Array([tableId]).buffer)],
    programId
  );
}

/** @deprecated Use deriveEscrowVaultPda instead */
export function deriveEscrowPda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return deriveEscrowVaultPda(tableId, programId);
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

  return { tableId, players, buyInAmount, pot, currentTurnIndex, state, maxPlayers, bump, turnCount, createdAt: Math.floor(Date.now() / 1000) };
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

  return { tableId, player, cardOne, cardTwo, cardThree, betAmount, state, bump };
}
