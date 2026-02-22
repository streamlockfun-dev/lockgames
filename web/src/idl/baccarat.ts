import { PublicKey } from "@solana/web3.js";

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
// Stub deserialization — mock mode bypasses these
// ---------------------------------------------------------------------------

export function parseBaccaratTable(_data: Buffer): BaccaratTable {
  throw new Error("parseBaccaratTable: not implemented — use mock mode");
}

export function parseBaccaratRound(_data: Buffer): BaccaratRound {
  throw new Error("parseBaccaratRound: not implemented — use mock mode");
}
