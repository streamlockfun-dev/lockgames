"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  Connection,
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
  LOCK_TOKEN_DECIMALS,
  DELEGATION_PROGRAM_ID,
  getErValidator,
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
  deriveDelegateBufferPda,
  deriveDelegationRecordPda,
  deriveDelegationMetadataPda,
  parseTable,
  parseTurn,
} from "@/idl/in_between";

import { isInBetween, hitsPost, isPair } from "@/lib/cardUtils";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";
import { notifyCreditsChanged } from "@/hooks/useCredits";
import { supabase } from "@/lib/supabase";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS; // 1 credit in base units

// ---------------------------------------------------------------------------
// VRF constants (MagicBlock)
// ---------------------------------------------------------------------------

const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
// Ephemeral queue for VRF requests on the ER validator (different from base layer queue)
const DEFAULT_EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");

function deriveProgramIdentityPda(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("identity")],
    programId
  );
}

// ---------------------------------------------------------------------------
// ER (Ephemeral Rollup) connection helper
// ---------------------------------------------------------------------------

function useErConnection(): Connection {
  const erValidator = getErValidator();
  return useMemo(
    () => new Connection(erValidator.endpoint, "confirmed"),
    [erValidator.endpoint]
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
// Credit API helpers (fire-and-forget with error logging)
// ---------------------------------------------------------------------------

async function debitCreditsForCreateTable(
  wallet: string,
  tableId: string,
  buyInAmount: string
): Promise<void> {
  try {
    await fetch("/api/credits/inbetween/create-table", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, tableId, buyInAmount }),
    });
    notifyCreditsChanged();
  } catch (err) {
    console.error("[credits] Failed to debit credits for create-table:", err);
  }
}

async function debitCreditsForJoinTable(
  wallet: string,
  tableId: string
): Promise<void> {
  try {
    await fetch("/api/credits/inbetween/join-table", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, tableId }),
    });
    notifyCreditsChanged();
  } catch (err) {
    console.error("[credits] Failed to debit credits for join-table:", err);
  }
}

async function settleCredits(
  wallet: string,
  tableId: string
): Promise<void> {
  try {
    await fetch("/api/credits/inbetween/settle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, tableId }),
    });
    notifyCreditsChanged();
  } catch (err) {
    console.error("[credits] Failed to settle credits:", err);
  }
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
    balances: [BigInt(0)],
    settled: [false],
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
      buyInAmount: BigInt(0.1 * CREDIT_UNIT),
      pot: BigInt(0.1 * CREDIT_UNIT),
      currentTurnIndex: 0,
      state: TableState.Active,
      maxPlayers: 1,
      bump: 0,
      turnCount: 0,
      balances: [BigInt(0)],
      settled: [false],
      createdAt: now - 120, // 2 min ago
    },
    {
      tableId: BigInt(1001),
      players: [MOCK_PK_1, MOCK_PK_2],
      buyInAmount: BigInt(0.1 * CREDIT_UNIT),
      pot: BigInt(0.2 * CREDIT_UNIT),
      currentTurnIndex: 0,
      state: TableState.WaitingForPlayers,
      maxPlayers: 4,
      bump: 0,
      turnCount: 0,
      balances: [BigInt(0), BigInt(0)],
      settled: [false, false],
      createdAt: now - 3600, // 1 hour ago
    },
    {
      tableId: BigInt(1002),
      players: [MOCK_PK_1, MOCK_PK_2, MOCK_PK_1],
      buyInAmount: BigInt(0.5 * CREDIT_UNIT),
      pot: BigInt(1.8 * CREDIT_UNIT),
      currentTurnIndex: 1,
      state: TableState.Active,
      maxPlayers: 6,
      bump: 0,
      turnCount: 0,
      balances: [BigInt(0), BigInt(0), BigInt(0)],
      settled: [false, false, false],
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

      // Enrich with real created_at from Supabase (on-chain Table has no created_at)
      const tableIds = tables.map((t) => Number(t.tableId));
      if (tableIds.length > 0) {
        const { data: rows } = await supabase
          .from("inbetween_tables")
          .select("table_id, created_at")
          .in("table_id", tableIds);
        const createdAtByTableId = new Map<number, number>();
        if (rows) {
          for (const r of rows) {
            const unix = r.created_at ? Math.floor(new Date(r.created_at).getTime() / 1000) : 0;
            createdAtByTableId.set(r.table_id, unix);
          }
        }
        for (const t of tables) {
          const fromDb = createdAtByTableId.get(Number(t.tableId));
          if (fromDb) t.createdAt = fromDb;
        }
      }

      const tablesWithTime = tables.filter((t) => t.createdAt > 0);
      setState((s) => ({ ...s, tables: tablesWithTime, loading: false }));
    } catch (err) {
      console.error("Failed to fetch tables:", err);
      setState((s) => ({ ...s, tables: getMockTables(publicKey), loading: false }));
    }
  }, [connection, isProgramDeployed, publicKey]);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  // Create table (on-chain + debit credits via API)
  const createTable = useCallback(
    async (buyInSol: number, maxPlayers: number) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return null;
      }

      const buyInLamports = BigInt(Math.floor(buyInSol * CREDIT_UNIT));
      if (buyInLamports < BigInt(IN_BETWEEN_MIN_BUY_IN)) {
        showTxError(new Error(`Minimum buy-in is ${IN_BETWEEN_MIN_BUY_IN / CREDIT_UNIT} credits`));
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

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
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

        // Debit buy-in credits from Supabase (fire-and-forget)
        debitCreditsForCreateTable(
          publicKey.toBase58(),
          tableId.toString(),
          buyInLamports.toString()
        );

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

  // Join table (on-chain + debit credits via API)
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
                    balances: [...t.balances, BigInt(0)],
                    settled: [...t.settled, false],
                  }
                : t
            ),
          }));
          showTxSuccess("mock-join-" + Date.now(), "Joined table!");
          return true;
        }

        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);

        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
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
        showTxSuccess(sig, "Joined table!");

        // Debit buy-in credits from Supabase (fire-and-forget)
        debitCreditsForJoinTable(publicKey.toBase58(), tableId.toString());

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
  /** Whether the table is currently delegated to ER */
  isDelegated: boolean;
  /** True while delegation/undelegation/settlement is in progress */
  settling: boolean;
  /** True when game is active but delegation failed/was rejected — blocks gameplay until retried */
  needsDelegation: boolean;
  /** Pending pair bet direction for the current user (survives remounts; used when resolving) */
  pendingPairDirection: {
    player: PublicKey;
    cardOne: number;
    cardTwo: number;
    direction: "up" | "down";
  } | null;
  /** Signature of the settle/cashout tx (displayed after successful cashout) */
  settleSignature: string | null;
}

export function useInBetweenTable(tableId: bigint | null) {
  const { connection } = useConnection();
  const erConnection = useErConnection();
  const { publicKey, sendTransaction, signTransaction, connected } = useWallet();

  const [state, setState] = useState<ActiveTableState>({
    table: null,
    currentTurn: null,
    turnLog: [],
    loading: true,
    betting: false,
    dealing: false,
    isMyTurn: false,
    lastBetSignature: null,
    isDelegated: false,
    settling: false,
    needsDelegation: false,
    pendingPairDirection: null,
    settleSignature: null,
  });

  /** Synchronous guard so double-clicks on Place Bet / Skip / Deal Next are ignored before re-render */
  const actionInProgressRef = useRef(false);

  /** Stores the user's pair direction choice so fetchState can determine the correct outcome */
  const pairDirectionRef = useRef<"up" | "down" | null>(null);

  const isProgramDeployed = !IN_BETWEEN_PROGRAM_ID.equals(PublicKey.default);

  // Sign locally then send raw tx via a specific connection.
  // This is needed for ER transactions because the wallet adapter's sendTransaction
  // routes through the wallet extension's own RPC (devnet), not our ER endpoint.
  const signAndSendRaw = useCallback(async (tx: Transaction, conn: Connection): Promise<string> => {
    if (!signTransaction || !publicKey) throw new Error("Wallet does not support signing");
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.feePayer = publicKey;
    const signed = await signTransaction(tx);
    const sig = await conn.sendRawTransaction(signed.serialize(), { skipPreflight: true });
    await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    return sig;
  }, [signTransaction, publicKey]);

  // Check if a PDA is delegated by checking if the delegation record exists
  const checkDelegated = useCallback(async (tablePda: PublicKey): Promise<boolean> => {
    try {
      const [delegationRecord] = deriveDelegationRecordPda(tablePda);
      const acct = await connection.getAccountInfo(delegationRecord);
      return acct !== null && acct.data.length > 0;
    } catch {
      return false;
    }
  }, [connection]);

  // Fetch table + turn state (pure data fetch, no subscriptions)
  const fetchState = useCallback(async () => {
    if (!tableId) return;

    if (!isProgramDeployed) {
      const me = publicKey ?? PublicKey.default;
      const mockTable: Table = {
        tableId,
        players: [me],
        buyInAmount: BigInt(0.1 * CREDIT_UNIT),
        pot: BigInt(0.1 * CREDIT_UNIT),
        currentTurnIndex: 0,
        state: TableState.Active,
        maxPlayers: 1,
        bump: 0,
        turnCount: 0,
        balances: [BigInt(0)],
        settled: [false],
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
        isDelegated: false,
        settling: false,
        needsDelegation: false,
        pendingPairDirection: null,
        settleSignature: null,
      });
      return;
    }

    try {
      const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);

      // Check if delegated — if so, read from ER connection
      const delegated = await checkDelegated(tablePda);
      const conn = delegated ? erConnection : connection;
      console.log("[fetchState] reading from", delegated ? "ER" : "base layer", "tablePda:", tablePda.toBase58());

      const tableAccount = await conn.getAccountInfo(tablePda);
      if (!tableAccount) {
        setState((s) => ({ ...s, loading: false }));
        return;
      }

      const table = parseTable(tableAccount.data as Buffer);

      // Single Turn PDA per table (no turn index in seeds)
      const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
      const turnAccount = await conn.getAccountInfo(turnPda);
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
        isDelegated: delegated,
      });

      setState((s) => {
        // Detect a newly resolved turn to build a turn log entry
        let newTurnLog = s.turnLog;
        if (
          currentTurn?.state === TurnState.Resolved &&
          currentTurn.cardThree != null &&
          // Ensure we haven't already logged this exact resolution (by state)
          !(
            s.currentTurn?.state === TurnState.Resolved &&
            s.currentTurn?.cardOne === currentTurn.cardOne &&
            s.currentTurn?.cardTwo === currentTurn.cardTwo &&
            s.currentTurn?.cardThree === currentTurn.cardThree &&
            s.currentTurn?.player.equals(currentTurn.player)
          )
        ) {
          const c3 = currentTurn.cardThree;
          // Also skip if we already have a log entry for this exact turn (avoids duplicate
          // entry with wrong outcome when fetchState runs twice before state updates)
          const alreadyLogged = s.turnLog.some(
            (e) =>
              e.player.equals(currentTurn.player) &&
              e.cardOne === currentTurn.cardOne &&
              e.cardTwo === currentTurn.cardTwo &&
              e.cardThree === c3 &&
              e.betAmount === currentTurn.betAmount
          );
          if (!alreadyLogged) {
            let outcome: TurnOutcome;
            const isMyPairTurn =
              publicKey != null && currentTurn.player.equals(publicKey);
            if (isPair(currentTurn.cardOne, currentTurn.cardTwo)) {
              // Only use stored direction for the current user's turn; otherwise we don't know their choice
              const dir =
                isMyPairTurn &&
                s.pendingPairDirection &&
                s.pendingPairDirection.player.equals(currentTurn.player) &&
                s.pendingPairDirection.cardOne === currentTurn.cardOne &&
                s.pendingPairDirection.cardTwo === currentTurn.cardTwo
                  ? s.pendingPairDirection.direction
                  : pairDirectionRef.current;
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
              if (isMyPairTurn) {
                pairDirectionRef.current = null;
              }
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
        }

        // Clear pending pair direction after we used it for our turn (we built the log entry above)
        let nextPendingPairDirection = s.pendingPairDirection;
        if (
          newTurnLog !== s.turnLog &&
          publicKey != null &&
          currentTurn?.player.equals(publicKey) &&
          isPair(currentTurn.cardOne, currentTurn.cardTwo) &&
          s.pendingPairDirection &&
          s.pendingPairDirection.player.equals(publicKey) &&
          s.pendingPairDirection.cardOne === currentTurn.cardOne &&
          s.pendingPairDirection.cardTwo === currentTurn.cardTwo
        ) {
          nextPendingPairDirection = null;
        }

        return {
          ...s,
          table,
          currentTurn,
          turnLog: newTurnLog,
          pendingPairDirection: nextPendingPairDirection,
          loading: false,
          isMyTurn,
          isDelegated: delegated,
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
  }, [tableId, connection, erConnection, publicKey, isProgramDeployed, checkDelegated]);

  // Initial fetch + polling interval for on-chain state changes (VRF callbacks)
  useEffect(() => {
    fetchState();

    // Poll every 2s while game is active to pick up VRF callbacks
    if (isProgramDeployed && tableId) {
      const interval = setInterval(fetchState, 2000);
      return () => clearInterval(interval);
    }
  }, [fetchState, isProgramDeployed, tableId]);

  // Place bet — sends to ER connection when delegated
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
      if (isProgramDeployed && !state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER before playing. Click 'Delegate to ER' to retry."));
        return;
      }
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;

      // Store direction for pair bets so fetchState can determine the correct outcome
      pairDirectionRef.current = direction ?? null;

      setState((s) => {
        const next: ActiveTableState = { ...s, betting: true };
        if (
          direction != null &&
          publicKey &&
          s.currentTurn &&
          isPair(s.currentTurn.cardOne, s.currentTurn.cardTwo)
        ) {
          next.pendingPairDirection = {
            player: publicKey,
            cardOne: s.currentTurn.cardOne,
            cardTwo: s.currentTurn.cardTwo,
            direction,
          };
        }
        return next;
      });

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

        // === On-chain: place_bet via VRF ===
        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);

        const vrfQueue = state.isDelegated ? DEFAULT_EPHEMERAL_QUEUE : DEFAULT_QUEUE;
        const isPairTurn = state.currentTurn && isPair(state.currentTurn.cardOne, state.currentTurn.cardTwo);
        const pairDirectionByte =
          isPairTurn && direction === "up" ? 1 : isPairTurn && direction === "down" ? 2 : 0;
        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: vrfQueue, isSigner: false, isWritable: true },
            { pubkey: programIdentity, isSigner: false, isWritable: false },
            { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("place_bet"),
            encodeBigUint64LE(tableId),
            encodeBigUint64LE(betLamports),
            Buffer.from([pairDirectionByte]),
          ]),
        });

        // Send to ER when delegated, base layer otherwise
        const tx = new Transaction().add(ix);
        const sig = state.isDelegated
          ? await signAndSendRaw(tx, erConnection)
          : await sendTransaction(tx, connection);
        if (!state.isDelegated) await connection.confirmTransaction(sig, "confirmed");
        setState((s) => ({ ...s, lastBetSignature: sig, betting: false }));
        showTxSuccess(sig, "Bet placed! Waiting for VRF...", state.isDelegated);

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
      erConnection,
      sendTransaction,
      signAndSendRaw,
      tableId,
      state.table,
      state.currentTurn,
      state.isMyTurn,
      state.isDelegated,
      isProgramDeployed,
      fetchState,
    ]
  );

  // Deal next turn (called after a bet resolves — turn state == Resolved)
  const dealNext = useCallback(
    async () => {
      if (!publicKey || !connected || !tableId) return;
      if (isProgramDeployed && !state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER before playing. Click 'Delegate to ER' to retry."));
        return;
      }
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

        const vrfQueue = state.isDelegated ? DEFAULT_EPHEMERAL_QUEUE : DEFAULT_QUEUE;
        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: vrfQueue, isSigner: false, isWritable: true },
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

        // Send to ER when delegated
        const tx = new Transaction().add(ix);
        const sig = state.isDelegated
          ? await signAndSendRaw(tx, erConnection)
          : await sendTransaction(tx, connection);
        if (!state.isDelegated) await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Dealing next hand...", state.isDelegated);
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        actionInProgressRef.current = false;
        setState((s) => ({ ...s, dealing: false }));
      }
    },
    [publicKey, connected, connection, erConnection, sendTransaction, signAndSendRaw, tableId, state.isDelegated, isProgramDeployed, fetchState]
  );

  // Skip turn — sends to ER when delegated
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
      if (isProgramDeployed && !state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER before playing. Click 'Delegate to ER' to retry."));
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

          showTxSuccess(mockSig, "Turn skipped -- 0.1 credit penalty.");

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

        // === On-chain: skip_turn via VRF ===
        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);

        const vrfQueue = state.isDelegated ? DEFAULT_EPHEMERAL_QUEUE : DEFAULT_QUEUE;
        const ix = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: vrfQueue, isSigner: false, isWritable: true },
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

        // Send to ER when delegated
        const tx = new Transaction().add(ix);
        const sig = state.isDelegated
          ? await signAndSendRaw(tx, erConnection)
          : await sendTransaction(tx, connection);
        if (!state.isDelegated) await connection.confirmTransaction(sig, "confirmed");
        setState((s) => ({ ...s, lastBetSignature: sig }));
        showTxSuccess(sig, "Turn skipped -- 0.1 credit penalty.", state.isDelegated);
        await fetchState();
      } catch (err) {
        console.error("[skipTurn] error:", err);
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
      erConnection,
      sendTransaction,
      signAndSendRaw,
      tableId,
      state.table,
      state.currentTurn,
      state.isMyTurn,
      state.isDelegated,
      isProgramDeployed,
      fetchState,
    ]
  );

  // Delegate table + turn PDAs to ER (standalone, can be retried)
  const delegateTable = useCallback(
    async () => {
      if (!publicKey || !connected || !tableId) return;
      if (!isProgramDeployed) return;

      try {
        const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
        const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
        const erValidator = getErValidator();

        const [bufferTable] = deriveDelegateBufferPda(tablePda, IN_BETWEEN_PROGRAM_ID);
        const [delegationRecordTable] = deriveDelegationRecordPda(tablePda);
        const [delegationMetadataTable] = deriveDelegationMetadataPda(tablePda);

        const [bufferTurn] = deriveDelegateBufferPda(turnPda, IN_BETWEEN_PROGRAM_ID);
        const [delegationRecordTurn] = deriveDelegationRecordPda(turnPda);
        const [delegationMetadataTurn] = deriveDelegationMetadataPda(turnPda);

        const delegateIx = new TransactionInstruction({
          programId: IN_BETWEEN_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: bufferTable, isSigner: false, isWritable: true },
            { pubkey: delegationRecordTable, isSigner: false, isWritable: true },
            { pubkey: delegationMetadataTable, isSigner: false, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: bufferTurn, isSigner: false, isWritable: true },
            { pubkey: delegationRecordTurn, isSigner: false, isWritable: true },
            { pubkey: delegationMetadataTurn, isSigner: false, isWritable: true },
            { pubkey: turnPda, isSigner: false, isWritable: true },
            { pubkey: IN_BETWEEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: DELEGATION_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([
            getDiscriminator("delegate_table"),
            encodeBigUint64LE(tableId),
          ]),
        });

        delegateIx.keys.push({
          pubkey: erValidator.pubkey,
          isSigner: false,
          isWritable: false,
        });

        const delegateTx = new Transaction().add(delegateIx);
        const delegateSig = await sendTransaction(delegateTx, connection);
        await connection.confirmTransaction(delegateSig, "confirmed");
        console.log("[delegateTable] delegate_table tx:", delegateSig);
        showTxSuccess(delegateSig, "Table delegated to ER!");

        setState((s) => ({ ...s, isDelegated: true, needsDelegation: false }));
        await fetchState();
      } catch (err) {
        showTxError(err);
        setState((s) => ({ ...s, needsDelegation: true }));
      }
    },
    [publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, fetchState]
  );

  // Start game + delegate to ER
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

      // === Step 1: start_game on base layer ===
      const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
      const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);
      const [programIdentity] = deriveProgramIdentityPda(IN_BETWEEN_PROGRAM_ID);

      const startIx = new TransactionInstruction({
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

      // === Send start_game (triggers VRF on base layer) ===
      const startTx = new Transaction().add(startIx);
      const startSig = await sendTransaction(startTx, connection);
      await connection.confirmTransaction(startSig, "confirmed");
      console.log("[startGame] start_game tx:", startSig);
      showTxSuccess(startSig, "Game started! Waiting for cards...");

      // === Wait for VRF callback to deal cards before delegating ===
      let cardsDealt = false;
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const turnAcct = await connection.getAccountInfo(turnPda);
        if (turnAcct) {
          const turn = parseTurn(turnAcct.data as Buffer);
          console.log("[startGame] polling VRF... turnState:", turn.state);
          if (turn.state === TurnState.CardsDealt) {
            cardsDealt = true;
            break;
          }
        }
      }

      if (!cardsDealt) {
        showTxError(new Error("VRF timed out — cards not dealt. Try refreshing."));
        await fetchState();
        return;
      }

      // === Delegate table + turn to ER (auto-triggered after VRF) ===
      await delegateTable();
    } catch (err) {
      showTxError(err);
      // If we got past start_game but delegation failed, mark as needing delegation
      setState((s) => ({ ...s, needsDelegation: !s.isDelegated }));
    }
  }, [publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, fetchState, delegateTable]);

  // ---------------------------------------------------------------------------
  // Shared helper: undelegate from ER + settle all players via API
  // ---------------------------------------------------------------------------
  const undelegateAndSettleAll = useCallback(async () => {
    if (!publicKey || !tableId) return;

    const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
    const [turnPda] = deriveTurnPda(tableId, IN_BETWEEN_PROGRAM_ID);

    // === Step 1: Undelegate (if still delegated) ===
    let undelegateSig: string | null = null;
    if (state.isDelegated) {
      const MAGIC_PROGRAM_ADDRESS = new PublicKey("Magic11111111111111111111111111111111111111");
      const MAGIC_CONTEXT_ADDRESS = new PublicKey("MagicContext1111111111111111111111111111111");

      const undelegateIx = new TransactionInstruction({
        programId: IN_BETWEEN_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
          { pubkey: turnPda, isSigner: false, isWritable: true },
          { pubkey: MAGIC_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
          { pubkey: MAGIC_CONTEXT_ADDRESS, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([
          getDiscriminator("undelegate_table"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const undelegateTx = new Transaction().add(undelegateIx);
      undelegateSig = await signAndSendRaw(undelegateTx, erConnection);
      console.log("[settle] undelegate_table tx (UNDELEGATION):", undelegateSig);
      showTxSuccess(undelegateSig, "undelegate_table — UNDELEGATION TX");

      await new Promise((r) => setTimeout(r, 3000));
      setState((s) => ({ ...s, isDelegated: false }));
    }

    // === Step 2: Settle ALL players via API (idempotent, reads on-chain balances) ===
    await settleCredits(publicKey.toBase58(), tableId.toString());

    const settleSig = undelegateSig ?? "settled-via-api";
    console.log("[settle] Credits settled for all players via API");
    showTxSuccess("settle-complete", "settle — Credits settled for all players");
    setState((s) => ({ ...s, settleSignature: settleSig }));
    await fetchState();
  }, [publicKey, tableId, erConnection, signAndSendRaw, state.isDelegated, fetchState]);

  // End game (host only) — finish_game on-chain, then undelegate + settle all
  const endGame = useCallback(async () => {
    if (!publicKey || !connected || !tableId || !state.table) return;
    if (state.table.state !== TableState.Active) return;
    if (!state.table.players[0]?.equals(publicKey)) {
      showTxError(new Error("Only the host can end the game"));
      return;
    }

    setState((s) => ({ ...s, settling: true }));

    try {
      if (!isProgramDeployed) {
        await new Promise((r) => setTimeout(r, 800));
        const mockSig = "mock-end-" + Date.now();
        setState((s) => ({
          ...s,
          table: s.table
            ? { ...s.table, state: TableState.Finished, settled: s.table.settled.map(() => true) }
            : null,
          settling: false,
          settleSignature: mockSig,
        }));
        showTxSuccess(mockSig, "Game ended! Credits settled.");
        return;
      }

      // === Step 1: finish_game on-chain (runs on ER when delegated) ===
      const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
      const finishIx = new TransactionInstruction({
        programId: IN_BETWEEN_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([
          getDiscriminator("finish_game"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(finishIx);
      const sig = state.isDelegated
        ? await signAndSendRaw(tx, erConnection)
        : await sendTransaction(tx, connection);
      if (!state.isDelegated) await connection.confirmTransaction(sig, "confirmed");
      console.log("[endGame] finish_game tx:", sig);
      showTxSuccess(sig, "finish_game — Game ended on-chain", state.isDelegated);

      // === Step 2 + 3: Undelegate + settle all players ===
      await undelegateAndSettleAll();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, settling: false }));
    }
  }, [publicKey, connected, connection, erConnection, sendTransaction, signAndSendRaw, tableId, state.table, state.isDelegated, isProgramDeployed, undelegateAndSettleAll]);

  // Cash out — for the Finished screen (game ended naturally via pot=0).
  // Any player can trigger this; the API settles everyone.
  const cashOut = useCallback(async () => {
    if (!publicKey || !connected || !tableId || !state.table) return;
    if (state.table.state !== TableState.Finished) return;

    setState((s) => ({ ...s, settling: true }));

    try {
      if (!isProgramDeployed) {
        await new Promise((r) => setTimeout(r, 800));
        const mockSig = "mock-cashout-" + Date.now();
        setState((s) => ({
          ...s,
          table: s.table
            ? { ...s.table, settled: s.table.settled.map(() => true) }
            : null,
          settling: false,
          settleSignature: mockSig,
        }));
        showTxSuccess(mockSig, "Credits settled!");
        return;
      }

      await undelegateAndSettleAll();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, settling: false }));
    }
  }, [publicKey, connected, tableId, state.table, isProgramDeployed, undelegateAndSettleAll]);

  return {
    ...state,
    placeBet,
    skipTurn,
    startGame,
    dealNext,
    delegateTable,
    endGame,
    cashOut,
    refetch: fetchState,
  };
}
