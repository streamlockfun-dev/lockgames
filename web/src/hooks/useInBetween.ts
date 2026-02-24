"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
} from "@solana/web3.js";
import {
  IN_BETWEEN_PROGRAM_ID,
  IN_BETWEEN_MAX_PLAYERS,
  IN_BETWEEN_MIN_BUY_IN,
  IN_BETWEEN_SKIP_FEE,
  GAME_MINT,
  TOKEN_2022_PROGRAM_ID,
  GAME_TOKEN_DECIMALS,
} from "@/constants";
import {
  Table,
  Turn,
  TableState,
  TurnState,
  TurnLogEntry,
  TurnOutcome,
  IDL,
  deriveTablePda,
  deriveTurnPda,
  deriveEscrowVaultPda,
  parseTable,
  parseTurn,
} from "@/idl/in_between";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

const GAME_UNIT = 10 ** GAME_TOKEN_DECIMALS; // 1 $GAME in base units
import { isInBetween, hitsPost, isPair } from "@/lib/cardUtils";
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

// Extract discriminators from the IDL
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

// ---------------------------------------------------------------------------
// Mock helpers for development
// ---------------------------------------------------------------------------

function randomTableId(): bigint {
  return BigInt(Math.floor(Math.random() * 100_000));
}

function createMockTable(
  tableId: bigint,
  buyIn: bigint,
  maxPlayers: number,
  creator: PublicKey
): Table {
  return {
    tableId,
    players: [creator],
    buyInAmount: buyIn,
    pot: buyIn,
    currentTurnIndex: 0,
    state: TableState.WaitingForPlayers,
    maxPlayers,
    bump: 0,
    turnCount: 0,
    createdAt: Math.floor(Date.now() / 1000),
  };
}

const MOCK_PK_1 = PublicKey.default;
const MOCK_PK_2 = SystemProgram.programId;

function getMockTables(walletKey?: PublicKey | null): Table[] {
  const me = walletKey ?? MOCK_PK_1;
  const now = Math.floor(Date.now() / 1000);
  return [
    {
      tableId: BigInt(999),
      players: [me],
      buyInAmount: BigInt(0.1 * GAME_UNIT),
      pot: BigInt(0.1 * GAME_UNIT),
      currentTurnIndex: 0,
      state: TableState.Active,
      maxPlayers: 1,
      bump: 0,
      turnCount: 0,
      createdAt: now - 120, // 2 min ago
    },
    {
      tableId: BigInt(1001),
      players: [MOCK_PK_1, MOCK_PK_2],
      buyInAmount: BigInt(0.1 * GAME_UNIT),
      pot: BigInt(0.2 * GAME_UNIT),
      currentTurnIndex: 0,
      state: TableState.WaitingForPlayers,
      maxPlayers: 4,
      bump: 0,
      turnCount: 0,
      createdAt: now - 3600, // 1 hour ago
    },
    {
      tableId: BigInt(1002),
      players: [MOCK_PK_1, MOCK_PK_2, MOCK_PK_1],
      buyInAmount: BigInt(0.5 * GAME_UNIT),
      pot: BigInt(1.8 * GAME_UNIT),
      currentTurnIndex: 1,
      state: TableState.Active,
      maxPlayers: 6,
      bump: 0,
      turnCount: 0,
      createdAt: now - 7200, // 2 hours ago
    },
  ];
}

// Table discriminator from IDL
const TABLE_DISCRIMINATOR = Buffer.from([34, 100, 138, 97, 236, 129, 230, 112]);

// ---------------------------------------------------------------------------
// Lobby hook — list of tables
// ---------------------------------------------------------------------------

export interface LobbyState {
  tables: Table[];
  loading: boolean;
  creating: boolean;
  joining: boolean;
}

export function useInBetweenLobby() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [state, setState] = useState<LobbyState>({
    tables: [],
    loading: true,
    creating: false,
    joining: false,
  });

  const isProgramDeployed = !IN_BETWEEN_PROGRAM_ID.equals(PublicKey.default);

  const fetchTables = useCallback(async () => {
    if (!isProgramDeployed) {
      setState((s) => ({ ...s, tables: getMockTables(publicKey), loading: false }));
      return;
    }

    try {
      const accounts = await connection.getProgramAccounts(IN_BETWEEN_PROGRAM_ID, {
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
            return parseTable(a.account.data as Buffer);
          } catch {
            return null;
          }
        })
        .filter((t): t is Table => t !== null);

      setState((s) => ({ ...s, tables, loading: false }));
    } catch (err) {
      console.error("Failed to fetch tables:", err);
      setState((s) => ({ ...s, tables: getMockTables(publicKey), loading: false }));
    }
  }, [connection, isProgramDeployed, publicKey]);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  // Create table
  const createTable = useCallback(
    async (buyInSol: number, maxPlayers: number) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return null;
      }

      const buyInLamports = BigInt(Math.floor(buyInSol * GAME_UNIT));
      if (buyInLamports < BigInt(IN_BETWEEN_MIN_BUY_IN)) {
        showTxError(new Error(`Minimum buy-in is ${IN_BETWEEN_MIN_BUY_IN / GAME_UNIT} $GAME`));
        return null;
      }

      if (maxPlayers < 1 || maxPlayers > IN_BETWEEN_MAX_PLAYERS) {
        showTxError(new Error(`Players must be between 1 and ${IN_BETWEEN_MAX_PLAYERS}`));
        return null;
      }

      setState((s) => ({ ...s, creating: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          const tableId = randomTableId();
          const newTable = createMockTable(tableId, buyInLamports, maxPlayers, publicKey);
          setState((s) => ({
            ...s,
            creating: false,
            tables: [...s.tables, newTable],
          }));
          showTxSuccess("mock-create-" + Date.now(), "Table created!");
          return tableId;
        }

        const tableId = randomTableId();
        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [escrowVaultPda] = deriveEscrowVaultPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: GAME_MINT, isSigner: false, isWritable: false },
            { pubkey: escrowVaultPda, isSigner: false, isWritable: true },
            { pubkey: payerGameAta, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("create_table"),
            encodeBigUint64LE(tableId),
            encodeBigUint64LE(buyInLamports),
            Buffer.from([maxPlayers]),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Table created!");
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

  // Join table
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
                ? {
                    ...t,
                    players: [...t.players, publicKey],
                    pot: t.pot + t.buyInAmount,
                  }
                : t
            ),
          }));
          showTxSuccess("mock-join-" + Date.now(), "Joined table!");
          return true;
        }

        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [escrowVaultPda] = deriveEscrowVaultPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: GAME_MINT, isSigner: false, isWritable: false },
            { pubkey: escrowVaultPda, isSigner: false, isWritable: true },
            { pubkey: payerGameAta, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("join_table"),
            encodeBigUint64LE(tableId),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Joined table!");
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
// Active table hook — in-game state
// ---------------------------------------------------------------------------

export interface ActiveTableState {
  table: Table | null;
  currentTurn: Turn | null;
  turnLog: TurnLogEntry[];
  loading: boolean;
  betting: boolean;
  /** True while deal_next tx is in progress; prevents double-clicks on Deal Next Hand */
  dealing: boolean;
  isMyTurn: boolean;
  /** Signature of the last bet/skip tx by this user (for showing on resolved screen) */
  lastBetSignature: string | null;
}

export function useInBetweenTable(tableId: bigint | null) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [state, setState] = useState<ActiveTableState>({
    table: null,
    currentTurn: null,
    turnLog: [],
    loading: true,
    betting: false,
    dealing: false,
    isMyTurn: false,
    lastBetSignature: null,
  });

  /** Synchronous guard so double-clicks on Place Bet / Skip / Deal Next are ignored before re-render */
  const actionInProgressRef = useRef(false);

  /** Stores the user's pair direction choice so fetchState can determine the correct outcome */
  const pairDirectionRef = useRef<"up" | "down" | null>(null);

  const isProgramDeployed = !IN_BETWEEN_PROGRAM_ID.equals(PublicKey.default);

  // Fetch table + turn state (pure data fetch, no subscriptions)
  const fetchState = useCallback(async () => {
    if (!tableId) return;

    if (!isProgramDeployed) {
      const me = publicKey ?? PublicKey.default;
      const mockTable: Table = {
        tableId,
        players: [me],
        buyInAmount: BigInt(0.1 * GAME_UNIT),
        pot: BigInt(0.1 * GAME_UNIT),
        currentTurnIndex: 0,
        state: TableState.Active,
        maxPlayers: 1,
        bump: 0,
        turnCount: 0,
        createdAt: Math.floor(Date.now() / 1000),
      };

      const cardOne = Math.floor(Math.random() * 13) + 1;
      const cardTwo = Math.floor(Math.random() * 13) + 1;

      const mockTurn: Turn = {
        tableId,
        player: mockTable.players[0],
        cardOne,
        cardTwo,
        cardThree: null,
        betAmount: BigInt(0),
        state: TurnState.CardsDealt,
        bump: 0,
      };

      const isMyTurn =
        publicKey != null &&
        mockTable.players[mockTable.currentTurnIndex]?.equals(publicKey);

      setState({
        table: mockTable,
        currentTurn: mockTurn,
        turnLog: [],
        loading: false,
        betting: false,
        dealing: false,
        isMyTurn,
        lastBetSignature: null,
      });
      return;
    }

    try {
      const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
      const tableAccount = await connection.getAccountInfo(tablePda);
      if (!tableAccount) {
        setState((s) => ({ ...s, loading: false }));
        return;
      }

      const table = parseTable(tableAccount.data as Buffer);

      // Single Turn PDA per table (no turn index in seeds)
      const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
      const turnAccount = await connection.getAccountInfo(turnPda);
      const currentTurn = turnAccount
        ? parseTurn(turnAccount.data as Buffer)
        : null;

      const currentPlayer = table.players[table.currentTurnIndex];
      const matchesIndex = publicKey != null && currentPlayer != null && currentPlayer.equals(publicKey);
      const matchesTurn = publicKey != null && currentTurn != null && currentTurn.player.equals(publicKey);
      const isMyTurn = matchesIndex || matchesTurn;

      console.log("[fetchState]", {
        tableState: table.state,
        turnState: currentTurn?.state ?? "no turn",
        currentTurnIndex: table.currentTurnIndex,
        turnCount: table.turnCount,
        pot: Number(table.pot),
        cardOne: currentTurn?.cardOne,
        cardTwo: currentTurn?.cardTwo,
        cardThree: currentTurn?.cardThree,
        isMyTurn,
      });

      setState((s) => {
        // Detect a newly resolved turn to build a turn log entry
        let newTurnLog = s.turnLog;
        if (
          currentTurn?.state === TurnState.Resolved &&
          currentTurn.cardThree != null &&
          // Ensure we haven't already logged this exact resolution
          !(
            s.currentTurn?.state === TurnState.Resolved &&
            s.currentTurn?.cardOne === currentTurn.cardOne &&
            s.currentTurn?.cardTwo === currentTurn.cardTwo &&
            s.currentTurn?.cardThree === currentTurn.cardThree &&
            s.currentTurn?.player.equals(currentTurn.player)
          )
        ) {
          const c3 = currentTurn.cardThree;
          let outcome: TurnOutcome;
          if (isPair(currentTurn.cardOne, currentTurn.cardTwo)) {
            const dir = pairDirectionRef.current;
            if (c3 === currentTurn.cardOne) {
              outcome = "post";
            } else if (
              (dir === "up" && c3 > currentTurn.cardOne) ||
              (dir === "down" && c3 < currentTurn.cardOne)
            ) {
              outcome = "win";
            } else {
              outcome = "loss";
            }
            // Clear the stored direction after use
            pairDirectionRef.current = null;
          } else {
            const won = isInBetween(currentTurn.cardOne, currentTurn.cardTwo, c3);
            const post = hitsPost(currentTurn.cardOne, currentTurn.cardTwo, c3);
            outcome = won ? "win" : post ? "post" : "loss";
          }

          const entry: TurnLogEntry = {
            player: currentTurn.player,
            cardOne: currentTurn.cardOne,
            cardTwo: currentTurn.cardTwo,
            cardThree: c3,
            betAmount: currentTurn.betAmount,
            outcome,
          };

          newTurnLog = [entry, ...s.turnLog].slice(0, 50);
        }

        return {
          ...s,
          table,
          currentTurn,
          turnLog: newTurnLog,
          loading: false,
          isMyTurn,
          // Only keep our bet signature when the resolved turn is ours
          lastBetSignature:
            currentTurn?.state === TurnState.Resolved &&
            publicKey != null &&
            currentTurn.player.equals(publicKey)
              ? s.lastBetSignature
              : null,
        };
      });
    } catch (err) {
      console.error("Failed to fetch table state:", err);
      setState((s) => ({ ...s, loading: false }));
    }
  }, [tableId, connection, publicKey, isProgramDeployed]);

  // Initial fetch + polling interval for on-chain state changes (VRF callbacks)
  useEffect(() => {
    fetchState();

    // Poll every 2s while game is active to pick up VRF callbacks
    if (isProgramDeployed && tableId) {
      const interval = setInterval(fetchState, 2000);
      return () => clearInterval(interval);
    }
  }, [fetchState, isProgramDeployed, tableId]);

  // Place bet
  const placeBet = useCallback(
    async (betLamports: bigint, direction?: "up" | "down") => {
      if (!publicKey || !connected || !tableId) {
        showTxError(new Error("Wallet not connected"));
        return;
      }
      if (!state.isMyTurn) {
        showTxError(new Error("Not your turn"));
        return;
      }
      if (state.table && betLamports > state.table.pot) {
        showTxError(new Error("Bet cannot exceed pot"));
        return;
      }
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;

      // Store direction for pair bets so fetchState can determine the correct outcome
      pairDirectionRef.current = direction ?? null;

      setState((s) => ({ ...s, betting: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));

          const cardThree = Math.floor(Math.random() * 13) + 1;
          const c1 = state.currentTurn!.cardOne;
          const c2 = state.currentTurn!.cardTwo;

          let outcome: TurnOutcome;
          let potDelta: bigint;
          if (isPair(c1, c2)) {
            console.log("[In-Between] Pair branch:", { c1, c2, cardThree, direction });
            if (cardThree === c1) {
              outcome = "post";
              potDelta = betLamports * BigInt(2);
            } else if (
              (direction === "up" && cardThree > c1) ||
              (direction === "down" && cardThree < c1)
            ) {
              outcome = "win";
              potDelta = -betLamports;
            } else {
              outcome = "loss";
              potDelta = betLamports;
            }
          } else {
            const won = isInBetween(c1, c2, cardThree);
            const post = hitsPost(c1, c2, cardThree);
            if (won) {
              outcome = "win";
              potDelta = -betLamports;
            } else if (post) {
              outcome = "post";
              potDelta = betLamports * BigInt(2);
            } else {
              outcome = "loss";
              potDelta = betLamports;
            }
          }

          const logEntry: TurnLogEntry = {
            player: publicKey,
            cardOne: c1,
            cardTwo: c2,
            cardThree,
            betAmount: betLamports,
            outcome,
          };

          const mockSig = "mock-bet-" + Date.now();
          setState((s) => {
            const newPot = (s.table?.pot ?? BigInt(0)) + potDelta;
            const nextTurnIdx =
              ((s.table?.currentTurnIndex ?? 0) + 1) %
              (s.table?.players.length ?? 1);

            const finished = newPot <= BigInt(0);

            return {
              ...s,
              betting: false,
              lastBetSignature: mockSig,
              currentTurn: s.currentTurn
                ? { ...s.currentTurn, cardThree, state: TurnState.Resolved, betAmount: betLamports }
                : null,
              turnLog: [logEntry, ...s.turnLog].slice(0, 5),
              table: s.table
                ? {
                    ...s.table,
                    pot: newPot < BigInt(0) ? BigInt(0) : newPot,
                    currentTurnIndex: nextTurnIdx,
                    state: finished ? TableState.Finished : s.table.state,
                  }
                : null,
            };
          });

          showTxSuccess(
            mockSig,
            outcome === "win" ? "You win!" : outcome === "post" ? "Hit the post! Double penalty." : "You lose."
          );

          setTimeout(() => {
            setState((s) => {
              if (!s.table || s.table.state === TableState.Finished) return s;
              const nc1 = Math.floor(Math.random() * 13) + 1;
              const nc2 = Math.floor(Math.random() * 13) + 1;

              return {
                ...s,
                currentTurn: {
                  tableId: s.table.tableId,
                  player: s.table.players[s.table.currentTurnIndex],
                  cardOne: nc1,
                  cardTwo: nc2,
                  cardThree: null,
                  betAmount: BigInt(0),
                  state: TurnState.CardsDealt,
                  bump: 0,
                },
                isMyTurn:
                  publicKey != null &&
                  s.table.players[s.table.currentTurnIndex]?.equals(publicKey),
              };
            });
          }, 2000);

          return;
        }

        // === On-chain: place_bet with 2x pre-deposit + VRF request ===
        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [escrowVaultPda] = deriveEscrowVaultPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: GAME_MINT, isSigner: false, isWritable: false },
            { pubkey: escrowVaultPda, isSigner: false, isWritable: true },
            { pubkey: payerGameAta, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
            { pubkey: programIdentity, isSigner: false, isWritable: false },
            { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("place_bet"),
            encodeBigUint64LE(tableId),
            encodeBigUint64LE(betLamports),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        setState((s) => ({ ...s, lastBetSignature: sig, betting: false }));
        showTxSuccess(sig, "Bet placed! Waiting for VRF...");

        // Immediately fetch to show BetPlaced state; the 2s interval
        // will pick up the VRF callback (Resolved) automatically.
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        actionInProgressRef.current = false;
        setState((s) => ({ ...s, betting: false }));
      }
    },
    [
      publicKey,
      connected,
      connection,
      sendTransaction,
      tableId,
      state.table,
      state.currentTurn,
      state.isMyTurn,
      isProgramDeployed,
      fetchState,
    ]
  );

  // Deal next turn (called after a bet resolves — turn state == Resolved)
  const dealNext = useCallback(
    async () => {
      if (!publicKey || !connected || !tableId) return;
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;
      flushSync(() => setState((s) => ({ ...s, dealing: true })));

      try {
        if (!isProgramDeployed) {
          actionInProgressRef.current = false;
          setState((s) => ({ ...s, dealing: false }));
          return; // mock mode auto-advances
        }

        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
            { pubkey: programIdentity, isSigner: false, isWritable: false },
            { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("deal_next"),
            encodeBigUint64LE(tableId),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Dealing next hand...");
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        actionInProgressRef.current = false;
        setState((s) => ({ ...s, dealing: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, fetchState]
  );

  // Skip turn
  const skipTurn = useCallback(
    async () => {
      if (!publicKey || !connected || !tableId) {
        showTxError(new Error("Wallet not connected"));
        return;
      }
      if (!state.isMyTurn) {
        showTxError(new Error("Not your turn"));
        return;
      }
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;

      setState((s) => ({ ...s, betting: true }));

      try {
        const skipFee = BigInt(IN_BETWEEN_SKIP_FEE);

        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 800));

          const c1 = state.currentTurn!.cardOne;
          const c2 = state.currentTurn!.cardTwo;

          const logEntry: TurnLogEntry = {
            player: publicKey,
            cardOne: c1,
            cardTwo: c2,
            cardThree: 0,
            betAmount: skipFee,
            outcome: "loss",
          };

          const mockSig = "mock-skip-" + Date.now();
          setState((s) => {
            const newPot = (s.table?.pot ?? BigInt(0)) + skipFee;
            const nextTurnIdx =
              ((s.table?.currentTurnIndex ?? 0) + 1) %
              (s.table?.players.length ?? 1);

            return {
              ...s,
              betting: false,
              lastBetSignature: mockSig,
              currentTurn: s.currentTurn
                ? { ...s.currentTurn, cardThree: null, state: TurnState.Resolved, betAmount: skipFee }
                : null,
              turnLog: [logEntry, ...s.turnLog].slice(0, 5),
              table: s.table
                ? {
                    ...s.table,
                    pot: newPot,
                    currentTurnIndex: nextTurnIdx,
                  }
                : null,
            };
          });

          showTxSuccess(mockSig, "Turn skipped — 0.01 $GAME penalty.");

          setTimeout(() => {
            setState((s) => {
              if (!s.table || s.table.state === TableState.Finished) return s;
              const nc1 = Math.floor(Math.random() * 13) + 1;
              const nc2 = Math.floor(Math.random() * 13) + 1;

              return {
                ...s,
                currentTurn: {
                  tableId: s.table.tableId,
                  player: s.table.players[s.table.currentTurnIndex],
                  cardOne: nc1,
                  cardTwo: nc2,
                  cardThree: null,
                  betAmount: BigInt(0),
                  state: TurnState.CardsDealt,
                  bump: 0,
                },
                isMyTurn:
                  publicKey != null &&
                  s.table.players[s.table.currentTurnIndex]?.equals(publicKey),
              };
            });
          }, 1500);

          return;
        }

        // === On-chain: skip_turn (reuses same Turn PDA) ===
        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [escrowVaultPda] = deriveEscrowVaultPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: GAME_MINT, isSigner: false, isWritable: false },
            { pubkey: escrowVaultPda, isSigner: false, isWritable: true },
            { pubkey: payerGameAta, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
            { pubkey: programIdentity, isSigner: false, isWritable: false },
            { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("skip_turn"),
            encodeBigUint64LE(tableId),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        setState((s) => ({ ...s, lastBetSignature: sig }));
        showTxSuccess(sig, "Turn skipped — 0.01 $GAME penalty.");
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        actionInProgressRef.current = false;
        setState((s) => ({ ...s, betting: false }));
      }
    },
    [
      publicKey,
      connected,
      connection,
      sendTransaction,
      tableId,
      state.table,
      state.currentTurn,
      state.isMyTurn,
      isProgramDeployed,
      fetchState,
    ]
  );

  // Start game
  const startGame = useCallback(async () => {
    if (!publicKey || !connected || !tableId) return;

    try {
      if (!isProgramDeployed) {
        await new Promise((r) => setTimeout(r, 1000));
        setState((s) => ({
          ...s,
          table: s.table ? { ...s.table, state: TableState.Active } : null,
        }));
        showTxSuccess("mock-start-" + Date.now(), "Game started!");
        setTimeout(() => fetchState(), 500);
        return;
      }

      // === On-chain: start_game ===
      const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
      const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
      const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);

      const ix = new TransactionInstruction({
        programId: IN_BETWEEN_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
          { pubkey: turnPda, isSigner: false, isWritable: true },
          { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
          { pubkey: programIdentity, isSigner: false, isWritable: false },
          { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
          { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([
          getDiscriminator("start_game"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, "Game started! Waiting for cards...");

      // Immediately fetch to show WaitingForCards state; the 2s interval
      // will pick up the VRF callback (CardsDealt) automatically.
      await fetchState();
    } catch (err) {
      showTxError(err);
    }
  }, [publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, fetchState]);

  return {
    ...state,
    placeBet,
    skipTurn,
    startGame,
    dealNext,
    refetch: fetchState,
  };
}
