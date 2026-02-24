"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  LAMPORTS_PER_SOL,
  SYSVAR_SLOT_HASHES_PUBKEY,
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
  IDL,
  type BaccaratRound,
  type PlayerHand,
  type DealtCard,
  deriveBaccaratTablePda,
  deriveBaccaratRoundPda,
  parseBaccaratTable,
  parseBaccaratRound,
} from "@/idl/baccarat";
import {
  baccaratHandScore,
  isNatural,
  deriveCardRank,
} from "@/lib/cardUtils";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";

// ---------------------------------------------------------------------------
// VRF constants (MagicBlock)
// ---------------------------------------------------------------------------

const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");

function deriveProgramIdentityPda(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("identity")],
    programId
  );
}

// ---------------------------------------------------------------------------
// Instruction builder helpers (using IDL discriminators)
// ---------------------------------------------------------------------------

function getDiscriminator(instructionName: string): Buffer {
  const ix = (IDL as any).instructions.find(
    (i: any) => i.name === instructionName
  );
  if (!ix) throw new Error(`Instruction ${instructionName} not found in IDL`);
  return Buffer.from(ix.discriminator);
}

function encodeBigUint64LE(value: bigint): Buffer {
  return Buffer.from(new BigUint64Array([value]).buffer);
}

// BaccaratTable account discriminator from IDL
const TABLE_DISCRIMINATOR = Buffer.from([31, 245, 3, 63, 7, 15, 117, 146]);
const ROUND_DISCRIMINATOR = Buffer.from([87, 127, 165, 51, 73, 78, 116, 174]);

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
  const { publicKey, sendTransaction, connected } = useWallet();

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
      const accounts = await connection.getProgramAccounts(BACCARAT_PROGRAM_ID, {
        filters: [
          {
            memcmp: {
              offset: 0,
              bytes: TABLE_DISCRIMINATOR.toString("base64"),
              encoding: "base64",
            },
          },
        ],
      });

      const tables = accounts
        .map((a) => {
          try {
            return parseBaccaratTable(a.account.data as Buffer);
          } catch {
            return null;
          }
        })
        .filter((t): t is BaccaratTable => t !== null);

      setState((s) => ({ ...s, tables, loading: false }));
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
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          const tableId = randomTableId();
          const maxBetLamports = BigInt(Math.floor(maxBetSol * LAMPORTS_PER_SOL));
          const newTable = createMockBaccaratTable(tableId, maxBetLamports, maxPlayers, publicKey);
          setState((s) => ({
            ...s,
            creating: false,
            tables: [...s.tables, newTable],
          }));
          showTxSuccess("mock-create-" + Date.now(), "Baccarat table created!");
          return tableId;
        }

        const tableId = randomTableId();
        const maxBetLamports = BigInt(Math.floor(maxBetSol * LAMPORTS_PER_SOL));
        const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);

        const ix = new TransactionInstruction({
          programId: BACCARAT_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("create_table"),
            encodeBigUint64LE(tableId),
            encodeBigUint64LE(maxBetLamports),
            Buffer.from([maxPlayers]),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Baccarat table created!");
        await fetchTables();
        return tableId;
      } catch (err) {
        showTxError(err);
        return null;
      } finally {
        setState((s) => ({ ...s, creating: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, isProgramDeployed, fetchTables]
  );

  const joinTable = useCallback(
    async (tableId: bigint) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return false;
      }

      setState((s) => ({ ...s, joining: true }));

      try {
        if (!isProgramDeployed) {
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
        }

        const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);

        const ix = new TransactionInstruction({
          programId: BACCARAT_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
          ],
          data: Buffer.concat([
            getDiscriminator("join_table"),
            encodeBigUint64LE(tableId),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Joined baccarat table!");
        await fetchTables();
        return true;
      } catch (err) {
        showTxError(err);
        return false;
      } finally {
        setState((s) => ({ ...s, joining: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, isProgramDeployed, fetchTables]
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
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [state, setState] = useState<BaccaratGameState>({
    table: null,
    round: null,
    roundLog: [],
    loading: true,
    phase: RoundPhase.Idle,
  });

  const actionInProgressRef = useRef(false);

  const isProgramDeployed = !BACCARAT_PROGRAM_ID.equals(PublicKey.default);

  // -----------------------------------------------------------------------
  // Fetch on-chain state (table + round)
  // -----------------------------------------------------------------------
  const fetchState = useCallback(async () => {
    if (!tableId) {
      setState((s) => ({ ...s, loading: false }));
      return;
    }

    if (!isProgramDeployed) {
      // Mock mode — initialize with a simple mock table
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
      return;
    }

    try {
      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const tableAccount = await connection.getAccountInfo(tablePda);
      if (!tableAccount) {
        setState((s) => ({ ...s, loading: false }));
        return;
      }

      const table = parseBaccaratTable(tableAccount.data as Buffer);

      // Try to fetch the round PDA (may not exist if no round active)
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
      const roundAccount = await connection.getAccountInfo(roundPda);
      const round = roundAccount
        ? parseBaccaratRound(roundAccount.data as Buffer)
        : null;

      const phase = round?.phase ?? RoundPhase.Idle;

      setState((s) => {
        // Detect newly resolved round for log entry
        let newRoundLog = s.roundLog;
        if (
          round?.phase === RoundPhase.Resolved &&
          s.round?.phase !== RoundPhase.Resolved
        ) {
          const logEntry: RoundLogEntry = {
            roundNumber: round.roundNumber,
            dealerScore: round.dealerScore,
            playerResults: round.playerHands.map((h) => ({
              player: h.player,
              score: h.score,
              outcome: h.outcome!,
            })),
          };
          newRoundLog = [logEntry, ...s.roundLog].slice(0, 50);
        }

        return {
          ...s,
          table,
          round,
          phase,
          roundLog: newRoundLog,
          loading: false,
        };
      });
    } catch (err) {
      console.error("Failed to fetch baccarat state:", err);
      setState((s) => ({ ...s, loading: false }));
    }
  }, [tableId, connection, publicKey, isProgramDeployed]);

  // Initial fetch + polling for VRF callbacks
  useEffect(() => {
    fetchState();

    if (isProgramDeployed && tableId) {
      const interval = setInterval(fetchState, 2000);
      return () => clearInterval(interval);
    }
  }, [fetchState, isProgramDeployed, tableId]);

  // -----------------------------------------------------------------------
  // Start game — transitions WaitingForPlayers → Active
  // -----------------------------------------------------------------------
  const startGame = useCallback(async () => {
    if (!publicKey || !connected || !tableId) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) {
        await new Promise((r) => setTimeout(r, 800));
        setState((s) => ({
          ...s,
          table: s.table
            ? { ...s.table, state: BaccaratTableState.Active }
            : null,
          phase: RoundPhase.Idle,
        }));
        showTxSuccess("mock-start-" + Date.now(), "Game started!");
        return;
      }

      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);

      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([
          getDiscriminator("start_game"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, "Game started!");
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, fetchState]);

  // -----------------------------------------------------------------------
  // Start a new round — deal cards via VRF
  // -----------------------------------------------------------------------
  const startRound = useCallback(async () => {
    if (!state.table || state.table.state !== BaccaratTableState.Active) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) {
        // Mock dealing
        const roundNumber = (state.table.roundCount ?? 0) + 1;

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

        // After deal animation, check naturals or go to player decisions
        setTimeout(() => {
          setState((s) => {
            if (!s.round) return s;

            const dealerNatural =
              s.round.dealerHand.length >= 2 &&
              isNatural(s.round.dealerHand[0].rank, s.round.dealerHand[1].rank);

            const anyPlayerNatural = s.round.playerHands.some(
              (h) => h.cards.length >= 2 && isNatural(h.cards[0].rank, h.cards[1].rank)
            );

            if (dealerNatural || anyPlayerNatural) {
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

        return;
      }

      // === On-chain: start_round with VRF ===
      if (!publicKey || !tableId) return;

      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
      const [programIdentity] = deriveProgramIdentityPda(BACCARAT_PROGRAM_ID);

      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: false },
          { pubkey: roundPda, isSigner: false, isWritable: true },
          { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
          { pubkey: programIdentity, isSigner: false, isWritable: false },
          { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
          { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([
          getDiscriminator("start_round"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, "Round started! Dealing cards...");
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [state.table, publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, fetchState]);

  // -----------------------------------------------------------------------
  // Player chooses Draw or Stand
  // -----------------------------------------------------------------------
  const playerDecide = useCallback(
    async (action: PlayerAction.Draw | PlayerAction.Stand) => {
      if (!publicKey || !state.round || state.phase !== RoundPhase.PlayerDecisions) return;
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;

      try {
        if (!isProgramDeployed) {
          // Mock decision
          await new Promise((r) => setTimeout(r, 400));

          setState((s) => {
            if (!s.round) return s;

            const idx = s.round.decisionIndex;
            const hand = s.round.playerHands[idx];
            if (!hand) return s;

            const updatedCards = [...hand.cards];
            if (action === PlayerAction.Draw) {
              updatedCards.push(randomCard());
            }

            const newScore = baccaratHandScore(updatedCards.map((c) => c.rank));

            const updatedHands = s.round.playerHands.map((h, i) =>
              i === idx
                ? { ...h, cards: updatedCards, score: newScore, action }
                : h
            );

            const nextIdx = idx + 1;
            const allDecided = nextIdx >= s.round.playerHands.length;

            if (allDecided) {
              let dealerCards = [...s.round.dealerHand];
              let dScore = baccaratHandScore(dealerCards.map((c) => c.rank));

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

          return;
        }

        // === On-chain: player_decide ===
        if (!tableId) return;

        const actionByte = action === PlayerAction.Stand ? 0 : 1;
        const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(BACCARAT_PROGRAM_ID);

        const ix = new TransactionInstruction({
          programId: BACCARAT_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: roundPda, isSigner: false, isWritable: true },
            { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
            { pubkey: programIdentity, isSigner: false, isWritable: false },
            { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("player_decide"),
            encodeBigUint64LE(tableId),
            Buffer.from([actionByte]),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(
          sig,
          action === PlayerAction.Draw ? "Drawing third card..." : "Standing!"
        );
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        actionInProgressRef.current = false;
      }
    },
    [publicKey, connected, connection, sendTransaction, tableId, state.round, state.phase, isProgramDeployed, fetchState]
  );

  // -----------------------------------------------------------------------
  // Mock: Revealing → Resolved transition
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (state.phase !== RoundPhase.Revealing || !state.round) return;
    if (isProgramDeployed) return; // on-chain resolves via VRF callback

    const revealTime = 300 + state.round.dealerHand.length * 400 + 1000;

    const timer = setTimeout(() => {
      setState((s) => {
        if (!s.round) return s;

        const dScore = s.round.dealerScore;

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
  }, [state.phase, state.round, isProgramDeployed]);

  // -----------------------------------------------------------------------
  // Next round — close Round PDA and reset
  // -----------------------------------------------------------------------
  const nextRound = useCallback(async () => {
    if (state.phase !== RoundPhase.Resolved) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) {
        setState((s) => ({
          ...s,
          phase: RoundPhase.Idle,
          round: null,
        }));
        return;
      }

      // === On-chain: next_round (closes Round PDA) ===
      if (!publicKey || !tableId) return;

      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);

      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: roundPda, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([
          getDiscriminator("next_round"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, "Ready for next round!");

      setState((s) => ({
        ...s,
        phase: RoundPhase.Idle,
        round: null,
      }));
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [state.phase, publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed]);

  return {
    ...state,
    startGame,
    startRound,
    playerDecide,
    nextRound,
  };
}
