"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  PublicKey,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  BACCARAT_PROGRAM_ID,
  BACCARAT_MAX_PLAYERS,
  BACCARAT_DEFAULT_MAX_BET_LAMPORTS,
  BACCARAT_DEALER_DRAW_THRESHOLD,
} from "@/constants";
import {
  BaccaratTable,
  BaccaratTableState,
  RoundPhase,
  PlayerAction,
  RoundOutcome,
  RoundLogEntry,
  type BaccaratRound,
  type PlayerHand,
  type DealtCard,
} from "@/idl/baccarat";
import {
  baccaratHandScore,
  isNatural,
  deriveCardRank,
} from "@/lib/cardUtils";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function randomTableId(): bigint {
  return BigInt(Math.floor(Math.random() * 100_000));
}

function randomCard(): DealtCard {
  const suitByte = Math.floor(Math.random() * 256);
  return { rank: deriveCardRank(Math.floor(Math.random() * 256)), suitByte };
}

const MOCK_PK_1 = PublicKey.default;
const MOCK_PK_2 = SystemProgram.programId;
const MOCK_PK_3 = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

function createMockBaccaratTable(
  tableId: bigint,
  maxBet: bigint,
  maxPlayers: number,
  creator: PublicKey
): BaccaratTable {
  return {
    tableId,
    players: [creator],
    maxBetLamports: maxBet,
    maxPlayers,
    state: BaccaratTableState.WaitingForPlayers,
    currentRound: null,
    roundCount: 0,
    bump: 0,
    createdAt: Math.floor(Date.now() / 1000),
  };
}

function getMockBaccaratTables(walletKey?: PublicKey | null): BaccaratTable[] {
  const me = walletKey ?? MOCK_PK_1;
  const now = Math.floor(Date.now() / 1000);
  return [
    {
      tableId: BigInt(2001),
      players: [me, MOCK_PK_2],
      maxBetLamports: BigInt(0.5 * LAMPORTS_PER_SOL),
      maxPlayers: 5,
      state: BaccaratTableState.Active,
      currentRound: null,
      roundCount: 3,
      bump: 0,
      createdAt: now - 300,
    },
    {
      tableId: BigInt(2002),
      players: [MOCK_PK_1, MOCK_PK_2, MOCK_PK_3],
      maxBetLamports: BigInt(1 * LAMPORTS_PER_SOL),
      maxPlayers: 7,
      state: BaccaratTableState.WaitingForPlayers,
      currentRound: null,
      roundCount: 0,
      bump: 0,
      createdAt: now - 1800,
    },
    {
      tableId: BigInt(2003),
      players: [MOCK_PK_2, MOCK_PK_3],
      maxBetLamports: BigInt(0.1 * LAMPORTS_PER_SOL),
      maxPlayers: 4,
      state: BaccaratTableState.Active,
      currentRound: null,
      roundCount: 7,
      bump: 0,
      createdAt: now - 5400,
    },
  ];
}

// ---------------------------------------------------------------------------
// Lobby hook
// ---------------------------------------------------------------------------

export interface BaccaratLobbyState {
  tables: BaccaratTable[];
  loading: boolean;
  creating: boolean;
  joining: boolean;
}

export function useBaccaratLobby() {
  const { connection } = useConnection();
  const { publicKey, connected } = useWallet();

  const [state, setState] = useState<BaccaratLobbyState>({
    tables: [],
    loading: true,
    creating: false,
    joining: false,
  });

  const isProgramDeployed = !BACCARAT_PROGRAM_ID.equals(PublicKey.default);

  const fetchTables = useCallback(async () => {
    if (!isProgramDeployed) {
      setState((s) => ({
        ...s,
        tables: getMockBaccaratTables(publicKey),
        loading: false,
      }));
      return;
    }

    try {
      setState((s) => ({
        ...s,
        tables: getMockBaccaratTables(publicKey),
        loading: false,
      }));
    } catch (err) {
      console.error("Failed to fetch baccarat tables:", err);
      setState((s) => ({
        ...s,
        tables: getMockBaccaratTables(publicKey),
        loading: false,
      }));
    }
  }, [connection, isProgramDeployed, publicKey]);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  const createTable = useCallback(
    async (maxBetSol: number, maxPlayers: number) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return null;
      }

      if (maxPlayers < 1 || maxPlayers > BACCARAT_MAX_PLAYERS) {
        showTxError(
          new Error(`Players must be between 1 and ${BACCARAT_MAX_PLAYERS}`)
        );
        return null;
      }

      setState((s) => ({ ...s, creating: true }));

      try {
        await new Promise((r) => setTimeout(r, 1500));
        const tableId = randomTableId();
        const maxBetLamports = BigInt(
          Math.floor(maxBetSol * LAMPORTS_PER_SOL)
        );
        const newTable = createMockBaccaratTable(
          tableId,
          maxBetLamports,
          maxPlayers,
          publicKey
        );
        setState((s) => ({
          ...s,
          creating: false,
          tables: [...s.tables, newTable],
        }));
        showTxSuccess("mock-create-" + Date.now(), "Baccarat table created!");
        return tableId;
      } catch (err) {
        showTxError(err);
        return null;
      } finally {
        setState((s) => ({ ...s, creating: false }));
      }
    },
    [publicKey, connected]
  );

  const joinTable = useCallback(
    async (tableId: bigint) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return false;
      }

      setState((s) => ({ ...s, joining: true }));

      try {
        await new Promise((r) => setTimeout(r, 1200));
        setState((s) => ({
          ...s,
          joining: false,
          tables: s.tables.map((t) =>
            t.tableId === tableId
              ? { ...t, players: [...t.players, publicKey] }
              : t
          ),
        }));
        showTxSuccess("mock-join-" + Date.now(), "Joined baccarat table!");
        return true;
      } catch (err) {
        showTxError(err);
        return false;
      } finally {
        setState((s) => ({ ...s, joining: false }));
      }
    },
    [publicKey, connected]
  );

  return { ...state, createTable, joinTable, refetch: fetchTables };
}

// ---------------------------------------------------------------------------
// Active table hook — player-vs-house state machine
// ---------------------------------------------------------------------------

export interface BaccaratGameState {
  table: BaccaratTable | null;
  round: BaccaratRound | null;
  roundLog: RoundLogEntry[];
  loading: boolean;
  phase: RoundPhase;
}

export function useBaccaratTable(tableId: bigint | null) {
  const { publicKey, connected } = useWallet();

  const [state, setState] = useState<BaccaratGameState>({
    table: null,
    round: null,
    roundLog: [],
    loading: true,
    phase: RoundPhase.Idle,
  });

  const actionInProgressRef = useRef(false);

  // Initialize table on mount
  useEffect(() => {
    if (!tableId) {
      setState((s) => ({ ...s, loading: false }));
      return;
    }

    const me = publicKey ?? MOCK_PK_1;
    const mockTable: BaccaratTable = {
      tableId,
      players: [me],
      maxBetLamports: BigInt(BACCARAT_DEFAULT_MAX_BET_LAMPORTS),
      maxPlayers: 1,
      state: BaccaratTableState.WaitingForPlayers,
      currentRound: null,
      roundCount: 0,
      bump: 0,
      createdAt: Math.floor(Date.now() / 1000),
    };

    setState({
      table: mockTable,
      round: null,
      roundLog: [],
      loading: false,
      phase: RoundPhase.Idle,
    });
  }, [tableId, publicKey]);

  // Start game — transitions WaitingForPlayers → Active
  const startGame = useCallback(async () => {
    if (!publicKey || !connected || !tableId) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      await new Promise((r) => setTimeout(r, 800));
      setState((s) => ({
        ...s,
        table: s.table
          ? { ...s.table, state: BaccaratTableState.Active }
          : null,
        phase: RoundPhase.Idle,
      }));
      showTxSuccess("mock-start-" + Date.now(), "Game started!");
    } finally {
      actionInProgressRef.current = false;
    }
  }, [publicKey, connected, tableId]);

  // Start a new round — deal 2 cards to each player + 2 to dealer
  const startRound = useCallback(async () => {
    if (!state.table || state.table.state !== BaccaratTableState.Active) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      const roundNumber = (state.table.roundCount ?? 0) + 1;

      // Deal 2 cards to each player
      const playerHands: PlayerHand[] = state.table.players.map((player) => {
        const c1 = randomCard();
        const c2 = randomCard();
        const score = baccaratHandScore([c1.rank, c2.rank]);
        return {
          player,
          cards: [c1, c2],
          score,
          action: PlayerAction.Waiting,
          outcome: null,
        };
      });

      // Deal 2 cards to dealer (hidden from players)
      const d1 = randomCard();
      const d2 = randomCard();

      const newRound: BaccaratRound = {
        roundNumber,
        phase: RoundPhase.Dealing,
        playerHands,
        dealerHand: [d1, d2],
        dealerScore: baccaratHandScore([d1.rank, d2.rank]),
        decisionIndex: 0,
      };

      setState((s) => ({
        ...s,
        round: newRound,
        phase: RoundPhase.Dealing,
        table: s.table
          ? { ...s.table, currentRound: newRound, roundCount: roundNumber }
          : null,
      }));

      // After deal animation, transition to player decisions
      setTimeout(() => {
        setState((s) => {
          if (!s.round) return s;

          // Check for naturals — if any player has a natural (8 or 9),
          // or dealer has a natural, skip straight to dealer turn
          const dealerNatural =
            s.round.dealerHand.length >= 2 &&
            isNatural(s.round.dealerHand[0].rank, s.round.dealerHand[1].rank);

          const anyPlayerNatural = s.round.playerHands.some(
            (h) => h.cards.length >= 2 && isNatural(h.cards[0].rank, h.cards[1].rank)
          );

          if (dealerNatural || anyPlayerNatural) {
            // Mark all players as Stand (no decisions when natural occurs)
            // Natural = no one draws, go straight to reveal
            const updatedHands = s.round.playerHands.map((h) => ({
              ...h,
              action: PlayerAction.Stand,
            }));
            return {
              ...s,
              phase: RoundPhase.Revealing,
              round: {
                ...s.round,
                phase: RoundPhase.Revealing,
                playerHands: updatedHands,
              },
            };
          }

          return {
            ...s,
            phase: RoundPhase.PlayerDecisions,
            round: {
              ...s.round,
              phase: RoundPhase.PlayerDecisions,
              decisionIndex: 0,
            },
          };
        });
      }, 1200);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [state.table]);

  // Player chooses Draw or Stand
  const playerDecide = useCallback(
    async (action: PlayerAction.Draw | PlayerAction.Stand) => {
      if (!publicKey || !state.round || state.phase !== RoundPhase.PlayerDecisions) return;
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;

      try {
        await new Promise((r) => setTimeout(r, 400));

        setState((s) => {
          if (!s.round) return s;

          const idx = s.round.decisionIndex;
          const hand = s.round.playerHands[idx];
          if (!hand) return s;

          // Apply action
          const updatedCards = [...hand.cards];
          if (action === PlayerAction.Draw) {
            const newCard = randomCard();
            updatedCards.push(newCard);
          }

          const newScore = baccaratHandScore(updatedCards.map((c) => c.rank));

          const updatedHands = s.round.playerHands.map((h, i) =>
            i === idx
              ? { ...h, cards: updatedCards, score: newScore, action }
              : h
          );

          const nextIdx = idx + 1;
          const allDecided = nextIdx >= s.round.playerHands.length;

          // All players decided — compute dealer draw and go straight to reveal
          if (allDecided) {
            let dealerCards = [...s.round.dealerHand];
            let dScore = baccaratHandScore(dealerCards.map((c) => c.rank));

            // Dealer draws if score < threshold (5)
            if (dealerCards.length === 2 && dScore < BACCARAT_DEALER_DRAW_THRESHOLD) {
              dealerCards.push(randomCard());
              dScore = baccaratHandScore(dealerCards.map((c) => c.rank));
            }

            return {
              ...s,
              phase: RoundPhase.Revealing,
              round: {
                ...s.round,
                phase: RoundPhase.Revealing,
                playerHands: updatedHands,
                decisionIndex: nextIdx,
                dealerHand: dealerCards,
                dealerScore: dScore,
              },
            };
          }

          return {
            ...s,
            round: {
              ...s.round,
              playerHands: updatedHands,
              decisionIndex: nextIdx,
            },
          };
        });
      } finally {
        actionInProgressRef.current = false;
      }
    },
    [publicKey, state.round, state.phase]
  );

  // Revealing — dealer cards are stagger-animating, then resolve outcomes
  useEffect(() => {
    if (state.phase !== RoundPhase.Revealing || !state.round) return;

    // Wait for the staggered card flip animation to finish:
    // 300ms initial + 400ms per card + 1000ms buffer for score pop-in
    const revealTime = 300 + state.round.dealerHand.length * 400 + 1000;

    const timer = setTimeout(() => {
      setState((s) => {
        if (!s.round) return s;

        const dScore = s.round.dealerScore;

        // Determine outcome for each player
        const resolvedHands = s.round.playerHands.map((h) => {
          let outcome: RoundOutcome;
          if (h.score > dScore) outcome = RoundOutcome.Win;
          else if (h.score < dScore) outcome = RoundOutcome.Lose;
          else outcome = RoundOutcome.Tie;
          return { ...h, outcome };
        });

        const logEntry: RoundLogEntry = {
          roundNumber: s.round.roundNumber,
          dealerScore: dScore,
          playerResults: resolvedHands.map((h) => ({
            player: h.player,
            score: h.score,
            outcome: h.outcome!,
          })),
        };

        return {
          ...s,
          phase: RoundPhase.Resolved,
          round: {
            ...s.round,
            phase: RoundPhase.Resolved,
            playerHands: resolvedHands,
          },
          roundLog: [logEntry, ...s.roundLog].slice(0, 50),
        };
      });
    }, revealTime);

    return () => clearTimeout(timer);
  }, [state.phase, state.round]);

  // Next round — reset for new deal
  const nextRound = useCallback(async () => {
    if (state.phase !== RoundPhase.Resolved) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      setState((s) => ({
        ...s,
        phase: RoundPhase.Idle,
        round: null,
      }));
    } finally {
      actionInProgressRef.current = false;
    }
  }, [state.phase]);

  return {
    ...state,
    startGame,
    startRound,
    playerDecide,
    nextRound,
  };
}
