import { PublicKey } from "@solana/web3.js";
import type { Idl } from "@coral-xyz/anchor";
import idlJson from "./baccarat.json";

// Re-export the Anchor IDL for use with discriminators
export const IDL = idlJson as Idl;

// ---------------------------------------------------------------------------
// Baccarat program account types — player-vs-house model
// ---------------------------------------------------------------------------

export enum BaccaratTableState {
  WaitingForPlayers = "WaitingForPlayers",
  Active = "Active",
  Finished = "Finished",
}

export enum RoundPhase {
  Idle = "Idle",
  Dealing = "Dealing",               // cards dealt: players see own hand, dealer hidden
  PlayerDecisions = "PlayerDecisions", // players choose draw or stand
  DealerTurn = "DealerTurn",          // dealer reveals & draws if < 5
  Revealing = "Revealing",             // all cards flip face-up
  Resolved = "Resolved",              // scores compared, winners determined
}

export enum PlayerAction {
  Waiting = "Waiting",   // hasn't decided yet
  Draw = "Draw",         // chose to draw a 3rd card
  Stand = "Stand",       // chose to stand
}

export enum RoundOutcome {
  Win = "Win",
  Lose = "Lose",
  Tie = "Tie",
}

// A card as dealt: rank 1-13, plus a suit byte for display
export interface DealtCard {
  rank: number; // 1-13
  suitByte: number; // randomness byte to derive suit
}

// One player's hand within a round
export interface PlayerHand {
  player: PublicKey;
  cards: DealtCard[];       // 2 or 3 cards
  score: number;            // baccarat score (sum mod 10)
  action: PlayerAction;     // draw / stand / waiting
  outcome: RoundOutcome | null; // set after resolve
}

export interface BaccaratRound {
  roundNumber: number;
  phase: RoundPhase;
  playerHands: PlayerHand[];
  dealerHand: DealtCard[];   // 2 or 3 cards
  dealerScore: number;
  decisionIndex: number;     // which player is currently deciding (index into playerHands)
}

export interface BaccaratTable {
  tableId: bigint;
  players: PublicKey[];
  maxBetLamports: bigint;
  maxPlayers: number;
  state: BaccaratTableState;
  currentRound: BaccaratRound | null;
  roundCount: number;
  bump: number;
  createdAt: number; // unix timestamp (seconds)
}

export interface RoundLogEntry {
  roundNumber: number;
  dealerScore: number;
  playerResults: { player: PublicKey; score: number; outcome: RoundOutcome }[];
}

// ---------------------------------------------------------------------------
// PDA derivation
// ---------------------------------------------------------------------------

export function deriveBaccaratTablePda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("baccarat_table"), Buffer.from(new BigUint64Array([tableId]).buffer)],
    programId
  );
}

export function deriveBaccaratRoundPda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("baccarat_round"), Buffer.from(new BigUint64Array([tableId]).buffer)],
    programId
  );
}

export function deriveBaccaratEscrowPda(
  tableId: bigint,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("baccarat_escrow"), Buffer.from(new BigUint64Array([tableId]).buffer)],
    programId
  );
}

// ---------------------------------------------------------------------------
// Deserialization helpers
// ---------------------------------------------------------------------------

const ANCHOR_DISC = 8;

const TABLE_STATES = [
  BaccaratTableState.WaitingForPlayers,
  BaccaratTableState.Active,
  BaccaratTableState.Finished,
];

const ROUND_PHASES = [
  RoundPhase.Idle,
  RoundPhase.Dealing,
  RoundPhase.PlayerDecisions,
  RoundPhase.DealerTurn,
  RoundPhase.Revealing,
  RoundPhase.Resolved,
];

const PLAYER_ACTIONS = [
  PlayerAction.Waiting,
  PlayerAction.Draw,
  PlayerAction.Stand,
];

const ROUND_OUTCOMES = [
  RoundOutcome.Win,
  RoundOutcome.Lose,
  RoundOutcome.Tie,
];

function readDealtCard(data: Buffer, offset: number): { card: DealtCard; newOffset: number } {
  const rank = data.readUInt8(offset);
  const suitByte = data.readUInt8(offset + 1);
  return { card: { rank, suitByte }, newOffset: offset + 2 };
}

function readDealtCardVec(data: Buffer, offset: number): { cards: DealtCard[]; newOffset: number } {
  const len = data.readUInt32LE(offset);
  let o = offset + 4;
  const cards: DealtCard[] = [];
  for (let i = 0; i < len; i++) {
    const { card, newOffset } = readDealtCard(data, o);
    cards.push(card);
    o = newOffset;
  }
  return { cards, newOffset: o };
}

function readPlayerHand(data: Buffer, offset: number): { hand: PlayerHand; newOffset: number } {
  let o = offset;

  const player = new PublicKey(data.subarray(o, o + 32));
  o += 32;

  const { cards, newOffset: afterCards } = readDealtCardVec(data, o);
  o = afterCards;

  const score = data.readUInt8(o);
  o += 1;

  const actionIdx = data.readUInt8(o);
  o += 1;
  const action = PLAYER_ACTIONS[actionIdx] ?? PlayerAction.Waiting;

  // Option<RoundOutcome> — Borsh: 0 = None, 1 = Some(variant_index)
  const hasOutcome = data.readUInt8(o) === 1;
  o += 1;
  let outcome: RoundOutcome | null = null;
  if (hasOutcome) {
    const outcomeIdx = data.readUInt8(o);
    o += 1;
    outcome = ROUND_OUTCOMES[outcomeIdx] ?? null;
  }

  return { hand: { player, cards, score, action, outcome }, newOffset: o };
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export function parseBaccaratTable(data: Buffer): BaccaratTable {
  let o = ANCHOR_DISC;

  const tableId = data.readBigUInt64LE(o);
  o += 8;

  // Vec<Pubkey>
  const playersLen = data.readUInt32LE(o);
  o += 4;
  const players: PublicKey[] = [];
  for (let i = 0; i < playersLen; i++) {
    players.push(new PublicKey(data.subarray(o, o + 32)));
    o += 32;
  }

  const maxBetLamports = data.readBigUInt64LE(o);
  o += 8;

  const maxPlayers = data.readUInt8(o);
  o += 1;

  const stateIdx = data.readUInt8(o);
  o += 1;
  const state = TABLE_STATES[stateIdx] ?? BaccaratTableState.Finished;

  const roundCount = data.readUInt32LE(o);
  o += 4;

  const bump = data.readUInt8(o);
  o += 1;

  const createdAt = Number(data.readBigInt64LE(o));

  return {
    tableId,
    players,
    maxBetLamports,
    maxPlayers,
    state,
    currentRound: null, // Round is a separate PDA
    roundCount,
    bump,
    createdAt,
  };
}

export function parseBaccaratRound(data: Buffer): BaccaratRound {
  let o = ANCHOR_DISC;

  // table_id (u64) — skip, not needed in the round type
  o += 8;

  const roundNumber = data.readUInt32LE(o);
  o += 4;

  const phaseIdx = data.readUInt8(o);
  o += 1;
  const phase = ROUND_PHASES[phaseIdx] ?? RoundPhase.Idle;

  // Vec<PlayerHand>
  const handsLen = data.readUInt32LE(o);
  o += 4;
  const playerHands: PlayerHand[] = [];
  for (let i = 0; i < handsLen; i++) {
    const { hand, newOffset } = readPlayerHand(data, o);
    playerHands.push(hand);
    o = newOffset;
  }

  // Vec<DealtCard> — dealer hand
  const { cards: dealerHand, newOffset: afterDealer } = readDealtCardVec(data, o);
  o = afterDealer;

  const dealerScore = data.readUInt8(o);
  o += 1;

  const decisionIndex = data.readUInt8(o);

  return { roundNumber, phase, playerHands, dealerHand, dealerScore, decisionIndex };
}
