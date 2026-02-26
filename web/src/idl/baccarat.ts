import { PublicKey } from "@solana/web3.js";
import type { Idl } from "@coral-xyz/anchor";
import idlJson from "./baccarat.json";

// Re-export the Anchor IDL for use with Program<BaccaratIdl>
export const IDL = idlJson as Idl;

// ---------------------------------------------------------------------------
// Baccarat program account types — mirrors the Anchor program
// ---------------------------------------------------------------------------

export enum BaccaratTableState {
  WaitingForPlayers = "WaitingForPlayers",
  Active = "Active",
  Finished = "Finished",
}

export enum RoundPhase {
  Idle = "Idle",
  Betting = "Betting",
  Dealing = "Dealing",
  PlayerDecisions = "PlayerDecisions",
  DealerTurn = "DealerTurn",
  Revealing = "Revealing",
  Resolved = "Resolved",
}

export enum PlayerAction {
  Waiting = "Waiting",
  Draw = "Draw",
  Stand = "Stand",
}

export enum RoundOutcome {
  Win = "Win",
  Lose = "Lose",
  Tie = "Tie",
}

export interface DealtCard {
  rank: number; // 1-13
  suitByte: number; // raw randomness byte for suit derivation
}

export interface PlayerHand {
  player: PublicKey;
  cards: DealtCard[];
  score: number;
  action: PlayerAction;
  outcome: RoundOutcome | null;
  betAmount: bigint;
}

export interface BaccaratRound {
  tableId: bigint;
  roundNumber: number;
  phase: RoundPhase;
  playerHands: PlayerHand[];
  dealerHand: DealtCard[];
  dealerScore: number;
  decisionIndex: number;
  vrfCount: number;
  bump: number;
}

export interface BaccaratTable {
  tableId: bigint;
  players: PublicKey[];
  buyInAmount: bigint;
  pot: bigint;
  maxPlayers: number;
  state: BaccaratTableState;
  roundCount: number;
  bump: number;
  createdAt: number;
  balances: bigint[];
  settled: boolean[];
}

export interface RoundLogEntry {
  roundNumber: number;
  dealerScore: number;
  playerResults: {
    player: PublicKey;
    score: number;
    outcome: RoundOutcome;
    betAmount: bigint;
  }[];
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

// ---------------------------------------------------------------------------
// Delegation PDA derivation (MagicBlock Ephemeral Rollups)
// ---------------------------------------------------------------------------

const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");

const DELEGATE_BUFFER_TAG = Buffer.from("buffer");
const DELEGATION_RECORD_TAG = Buffer.from("delegation");
const DELEGATION_METADATA_TAG = Buffer.from("delegation-metadata");

export function deriveDelegateBufferPda(
  account: PublicKey,
  programId: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATE_BUFFER_TAG, account.toBuffer()],
    programId
  );
}

export function deriveDelegationRecordPda(
  account: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATION_RECORD_TAG, account.toBuffer()],
    DELEGATION_PROGRAM_ID
  );
}

export function deriveDelegationMetadataPda(
  account: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [DELEGATION_METADATA_TAG, account.toBuffer()],
    DELEGATION_PROGRAM_ID
  );
}

// ---------------------------------------------------------------------------
// Permission PDA derivation (MagicBlock PER)
// ---------------------------------------------------------------------------

const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");

export function derivePermissionPda(account: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("permission:"), account.toBuffer()],
    PERMISSION_PROGRAM_ID
  );
}

// ---------------------------------------------------------------------------
// Deserialization
// ---------------------------------------------------------------------------

const ANCHOR_DISC = 8;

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

  const buyInAmount = data.readBigUInt64LE(o);
  o += 8;

  const pot = data.readBigUInt64LE(o);
  o += 8;

  const maxPlayers = data.readUInt8(o);
  o += 1;

  const stateIdx = data.readUInt8(o);
  o += 1;
  const states = [BaccaratTableState.WaitingForPlayers, BaccaratTableState.Active, BaccaratTableState.Finished];
  const state = states[stateIdx] ?? BaccaratTableState.Finished;

  const roundCount = data.readUInt32LE(o);
  o += 4;

  const bump = data.readUInt8(o);
  o += 1;

  const createdAt = Number(data.readBigInt64LE(o));
  o += 8;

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

  return { tableId, players, buyInAmount, pot, maxPlayers, state, roundCount, bump, createdAt, balances, settled };
}

// ---------------------------------------------------------------------------
// Round deserialization helpers
// ---------------------------------------------------------------------------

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
  const actions = [PlayerAction.Waiting, PlayerAction.Draw, PlayerAction.Stand];
  const action = actions[actionIdx] ?? PlayerAction.Waiting;

  // Option<RoundOutcome>
  const hasOutcome = data.readUInt8(o) === 1;
  o += 1;
  let outcome: RoundOutcome | null = null;
  if (hasOutcome) {
    const outcomeIdx = data.readUInt8(o);
    o += 1;
    const outcomes = [RoundOutcome.Win, RoundOutcome.Lose, RoundOutcome.Tie];
    outcome = outcomes[outcomeIdx] ?? null;
  }

  const betAmount = data.readBigUInt64LE(o);
  o += 8;

  return { hand: { player, cards, score, action, outcome, betAmount }, newOffset: o };
}

export function parseBaccaratRound(data: Buffer): BaccaratRound {
  let o = ANCHOR_DISC;

  const tableId = data.readBigUInt64LE(o);
  o += 8;

  const roundNumber = data.readUInt32LE(o);
  o += 4;

  const phaseIdx = data.readUInt8(o);
  o += 1;
  const phases = [
    RoundPhase.Idle,
    RoundPhase.Betting,
    RoundPhase.Dealing,
    RoundPhase.PlayerDecisions,
    RoundPhase.DealerTurn,
    RoundPhase.Revealing,
    RoundPhase.Resolved,
  ];
  const phase = phases[phaseIdx] ?? RoundPhase.Idle;

  // Vec<PlayerHand>
  const handsLen = data.readUInt32LE(o);
  o += 4;
  const playerHands: PlayerHand[] = [];
  for (let i = 0; i < handsLen; i++) {
    const { hand, newOffset } = readPlayerHand(data, o);
    playerHands.push(hand);
    o = newOffset;
  }

  // Vec<DealtCard> dealer_hand
  const { cards: dealerHand, newOffset: afterDealer } = readDealtCardVec(data, o);
  o = afterDealer;

  const dealerScore = data.readUInt8(o);
  o += 1;

  const decisionIndex = data.readUInt8(o);
  o += 1;

  const vrfCount = data.readUInt8(o);
  o += 1;

  const bump = data.readUInt8(o);
  o += 1;

  return { tableId, roundNumber, phase, playerHands, dealerHand, dealerScore, decisionIndex, vrfCount, bump };
}
