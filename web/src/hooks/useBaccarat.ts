"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  BACCARAT_PROGRAM_ID,
  BACCARAT_MAX_PLAYERS,
  BACCARAT_MIN_BUY_IN,
  LOCK_TOKEN_DECIMALS,
  DELEGATION_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  BACCARAT_USE_PER,
  getErValidator,
  ER_VALIDATORS,
} from "@/constants";
import {
  BaccaratTable,
  BaccaratTableState,
  BaccaratRound,
  RoundPhase,
  PlayerAction,
  RoundOutcome,
  RoundLogEntry,
  IDL,
  type PlayerHand,
  type DealtCard,
  deriveBaccaratTablePda,
  deriveBaccaratRoundPda,
  deriveDelegateBufferPda,
  deriveDelegationRecordPda,
  deriveDelegationMetadataPda,
  derivePermissionPda,
  parseBaccaratTable,
  parseBaccaratRound,
} from "@/idl/baccarat";
import { useTeeAuth } from "@/hooks/useTeeAuth";
import { getTeeValidatorPubkey } from "@/lib/magicblock";
import { baccaratHandScore, isNatural, deriveCardRank } from "@/lib/cardUtils";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";
import { notifyCreditsChanged } from "@/hooks/useCredits";
import { supabase } from "@/lib/supabase";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;

// ---------------------------------------------------------------------------
// VRF constants (MagicBlock)
// ---------------------------------------------------------------------------

const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
const DEFAULT_EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");

function deriveProgramIdentityPda(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("identity")],
    programId
  );
}

// ---------------------------------------------------------------------------
// Instruction builder helpers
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

// ---------------------------------------------------------------------------
// Credit API helpers (fire-and-forget with error logging)
// ---------------------------------------------------------------------------

async function debitCreditsForCreateTable(
  wallet: string,
  tableId: string,
  buyInAmount: string
): Promise<void> {
  try {
    await fetch("/api/credits/baccarat/create-table", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, tableId, buyInAmount }),
    });
    notifyCreditsChanged();
  } catch (err) {
    console.error("[baccarat credits] Failed to debit credits for create-table:", err);
  }
}

async function debitCreditsForJoinTable(
  wallet: string,
  tableId: string
): Promise<void> {
  try {
    await fetch("/api/credits/baccarat/join-table", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, tableId }),
    });
    notifyCreditsChanged();
  } catch (err) {
    console.error("[baccarat credits] Failed to debit credits for join-table:", err);
  }
}

async function settleCredits(
  wallet: string,
  tableId: string
): Promise<void> {
  try {
    await fetch("/api/credits/baccarat/settle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet, tableId }),
    });
    notifyCreditsChanged();
  } catch (err) {
    console.error("[baccarat credits] Failed to settle credits:", err);
  }
}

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

function createMockTable(
  tableId: bigint,
  buyIn: bigint,
  maxPlayers: number,
  creator: PublicKey
): BaccaratTable {
  return {
    tableId,
    players: [creator],
    buyInAmount: buyIn,
    pot: buyIn,
    maxPlayers,
    state: BaccaratTableState.WaitingForPlayers,
    roundCount: 0,
    bump: 0,
    createdAt: Math.floor(Date.now() / 1000),
    balances: [BigInt(0)],
    settled: [false],
  };
}

function getMockTables(walletKey?: PublicKey | null): BaccaratTable[] {
  const me = walletKey ?? MOCK_PK_1;
  const now = Math.floor(Date.now() / 1000);
  return [
    {
      tableId: BigInt(2001),
      players: [me, MOCK_PK_2],
      buyInAmount: BigInt(0.5 * CREDIT_UNIT),
      pot: BigInt(1.0 * CREDIT_UNIT),
      maxPlayers: 5,
      state: BaccaratTableState.Active,
      roundCount: 3,
      bump: 0,
      createdAt: now - 300,
      balances: [BigInt(0), BigInt(0)],
      settled: [false, false],
    },
    {
      tableId: BigInt(2002),
      players: [MOCK_PK_1, MOCK_PK_2],
      buyInAmount: BigInt(1 * CREDIT_UNIT),
      pot: BigInt(2 * CREDIT_UNIT),
      maxPlayers: 7,
      state: BaccaratTableState.WaitingForPlayers,
      roundCount: 0,
      bump: 0,
      createdAt: now - 1800,
      balances: [BigInt(0), BigInt(0)],
      settled: [false, false],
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

  // Separate connection for getProgramAccounts that won't retry on 429
  const lobbyConnection = useMemo(
    () =>
      new Connection(connection.rpcEndpoint, {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
      }),
    [connection.rpcEndpoint]
  );

  const [state, setState] = useState<BaccaratLobbyState>({
    tables: [],
    loading: true,
    creating: false,
    joining: false,
  });

  const isProgramDeployed = !BACCARAT_PROGRAM_ID.equals(PublicKey.default);

  const fetchTables = useCallback(async () => {
    if (!isProgramDeployed) {
      setState((s) => ({ ...s, tables: getMockTables(publicKey), loading: false }));
      return;
    }

    try {
      const accounts = await lobbyConnection.getProgramAccounts(BACCARAT_PROGRAM_ID, {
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

      // Enrich with created_at from Supabase
      const tableIds = tables.map((t) => Number(t.tableId));
      if (tableIds.length > 0) {
        const { data: rows } = await supabase
          .from("baccarat_tables")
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

      setState((s) => ({ ...s, tables, loading: false }));
    } catch (err) {
      console.error("Failed to fetch baccarat tables:", err);
      // On 429 or other errors, keep previously loaded tables (don't replace with mocks)
      setState((s) => ({ ...s, loading: false }));
    }
  }, [lobbyConnection, isProgramDeployed, publicKey]);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  const createTable = useCallback(
    async (buyInCredits: number, maxPlayers: number) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return null;
      }

      const buyInLamports = BigInt(Math.floor(buyInCredits * CREDIT_UNIT));
      if (buyInLamports < BigInt(BACCARAT_MIN_BUY_IN)) {
        showTxError(new Error(`Minimum buy-in is ${BACCARAT_MIN_BUY_IN / CREDIT_UNIT} credits`));
        return null;
      }

      if (maxPlayers < 1 || maxPlayers > BACCARAT_MAX_PLAYERS) {
        showTxError(new Error(`Players must be between 1 and ${BACCARAT_MAX_PLAYERS}`));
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
          showTxSuccess("mock-create-" + Date.now(), "Baccarat table created!");
          return tableId;
        }

        const tableId = randomTableId();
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
            encodeBigUint64LE(buyInLamports),
            Buffer.from([maxPlayers]),
          ]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Baccarat table created!");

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
// Active table hook — baccarat state machine with ER delegation
// ---------------------------------------------------------------------------

export interface BaccaratGameState {
  table: BaccaratTable | null;
  round: BaccaratRound | null;
  roundLog: RoundLogEntry[];
  loading: boolean;
  phase: RoundPhase;
  isDelegated: boolean;
  settling: boolean;
  needsDelegation: boolean;
  settleSignature: string | null;
}

export function useBaccaratTable(tableId: bigint | null) {
  const { connection } = useConnection();
  const { connection: perConnection, usePer, fallbackToEr, error: teeError } = useTeeAuth(tableId !== null);
  const { publicKey, sendTransaction, signTransaction, connected } = useWallet();

  const [state, setState] = useState<BaccaratGameState>({
    table: null,
    round: null,
    roundLog: [],
    loading: true,
    phase: RoundPhase.Idle,
    isDelegated: false,
    settling: false,
    needsDelegation: false,
    settleSignature: null,
  });

  const actionInProgressRef = useRef(false);
  const isProgramDeployed = !BACCARAT_PROGRAM_ID.equals(PublicKey.default);

  // Store perConnection in a ref so fetchState doesn't re-create when token changes
  const perConnectionRef = useRef(perConnection);
  perConnectionRef.current = perConnection;

  // Sign locally then send raw tx via a specific connection (needed for ER)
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

  // Sign+send with automatic fallback to ER on connection/network errors
  const signAndSendWithFallback = useCallback(async (tx: Transaction, conn: Connection): Promise<string> => {
    try {
      return await signAndSendRaw(tx, conn);
    } catch (err: any) {
      const isNetworkError =
        err?.message?.includes("fetch") ||
        err?.message?.includes("network") ||
        err?.message?.includes("timeout") ||
        err?.message?.includes("ECONNREFUSED") ||
        err?.message?.includes("503") ||
        err?.message?.includes("502");
      if (isNetworkError && usePer) {
        console.warn("[baccarat] Connection error, falling back to ER and retrying", err);
        fallbackToEr();
        const erConn = new Connection(getErValidator().endpoint, "confirmed");
        return await signAndSendRaw(tx, erConn);
      }
      throw err;
    }
  }, [signAndSendRaw, usePer, fallbackToEr]);

  // Check if a PDA is delegated
  const checkDelegated = useCallback(async (tablePda: PublicKey): Promise<boolean> => {
    try {
      const [delegationRecord] = deriveDelegationRecordPda(tablePda);
      const acct = await connection.getAccountInfo(delegationRecord);
      return acct !== null && acct.data.length > 0;
    } catch {
      return false;
    }
  }, [connection]);

  // -----------------------------------------------------------------------
  // Fetch table + round state
  // -----------------------------------------------------------------------
  const fetchState = useCallback(async () => {
    if (!tableId) return;

    if (!isProgramDeployed) {
      const me = publicKey ?? MOCK_PK_1;
      const mockTable: BaccaratTable = {
        tableId,
        players: [me],
        buyInAmount: BigInt(0.5 * CREDIT_UNIT),
        pot: BigInt(0.5 * CREDIT_UNIT),
        maxPlayers: 1,
        state: BaccaratTableState.WaitingForPlayers,
        roundCount: 0,
        bump: 0,
        createdAt: Math.floor(Date.now() / 1000),
        balances: [BigInt(0)],
        settled: [false],
      };
      setState({
        table: mockTable,
        round: null,
        roundLog: [],
        loading: false,
        phase: RoundPhase.Idle,
        isDelegated: false,
        settling: false,
        needsDelegation: false,
        settleSignature: null,
      });
      return;
    }

    try {
      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);

      // Check if delegated — if so, read from ER connection (use ref to avoid dep churn)
      const delegated = await checkDelegated(tablePda);
      const conn = delegated ? perConnectionRef.current : connection;
      console.log("[baccarat fetchState] reading from", delegated ? "ER" : "base layer");

      const tableAccount = await conn.getAccountInfo(tablePda);
      if (!tableAccount) {
        setState((s) => ({ ...s, loading: false }));
        return;
      }

      const table = parseBaccaratTable(tableAccount.data as Buffer);

      // Try to fetch the round PDA
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
      const roundAccount = await conn.getAccountInfo(roundPda);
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
              betAmount: h.betAmount,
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
          isDelegated: delegated,
        };
      });
    } catch (err) {
      console.error("Failed to fetch baccarat state:", err);
      setState((s) => ({ ...s, loading: false }));
    }
  }, [tableId, connection, publicKey, isProgramDeployed, checkDelegated]);

  // Initial fetch + polling
  useEffect(() => {
    fetchState();

    if (isProgramDeployed && tableId) {
      const interval = setInterval(fetchState, 2000);
      return () => clearInterval(interval);
    }
  }, [fetchState, isProgramDeployed, tableId]);

  // -----------------------------------------------------------------------
  // Delegate table + round PDAs — dual-path (PER or ER)
  // -----------------------------------------------------------------------
  const delegateErPath = useCallback(async () => {
    if (!publicKey || !tableId) return;

    const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
    const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
    const erValidator = getErValidator();

    const [bufferTable] = deriveDelegateBufferPda(tablePda, BACCARAT_PROGRAM_ID);
    const [delegationRecordTable] = deriveDelegationRecordPda(tablePda);
    const [delegationMetadataTable] = deriveDelegationMetadataPda(tablePda);

    const [bufferRound] = deriveDelegateBufferPda(roundPda, BACCARAT_PROGRAM_ID);
    const [delegationRecordRound] = deriveDelegationRecordPda(roundPda);
    const [delegationMetadataRound] = deriveDelegationMetadataPda(roundPda);

    const delegateIx = new TransactionInstruction({
      programId: BACCARAT_PROGRAM_ID,
      keys: [
        { pubkey: publicKey, isSigner: true, isWritable: true },
        { pubkey: bufferTable, isSigner: false, isWritable: true },
        { pubkey: delegationRecordTable, isSigner: false, isWritable: true },
        { pubkey: delegationMetadataTable, isSigner: false, isWritable: true },
        { pubkey: tablePda, isSigner: false, isWritable: true },
        { pubkey: bufferRound, isSigner: false, isWritable: true },
        { pubkey: delegationRecordRound, isSigner: false, isWritable: true },
        { pubkey: delegationMetadataRound, isSigner: false, isWritable: true },
        { pubkey: roundPda, isSigner: false, isWritable: true },
        { pubkey: BACCARAT_PROGRAM_ID, isSigner: false, isWritable: false },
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
    console.log("[baccarat] delegate_table (ER) tx:", delegateSig);
    showTxSuccess(delegateSig, "Table delegated to ER!");
  }, [publicKey, tableId, connection, sendTransaction]);

  const delegatePerPath = useCallback(async () => {
    if (!publicKey || !tableId) return;

    const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
    const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
    const [permissionTable] = derivePermissionPda(tablePda);
    const [permissionRound] = derivePermissionPda(roundPda);
    const teeValidator = getTeeValidatorPubkey();

    // Step 1: create_permission (base layer)
    const createPermIx = new TransactionInstruction({
      programId: BACCARAT_PROGRAM_ID,
      keys: [
        { pubkey: publicKey, isSigner: true, isWritable: true },
        { pubkey: tablePda, isSigner: false, isWritable: false },
        { pubkey: roundPda, isSigner: false, isWritable: false },
        { pubkey: permissionTable, isSigner: false, isWritable: true },
        { pubkey: permissionRound, isSigner: false, isWritable: true },
        { pubkey: PERMISSION_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([
        getDiscriminator("create_permission"),
        encodeBigUint64LE(tableId),
      ]),
    });

    const createPermTx = new Transaction().add(createPermIx);
    const createSig = await sendTransaction(createPermTx, connection);
    await connection.confirmTransaction(createSig, "confirmed");
    console.log("[baccarat] create_permission tx:", createSig);

    // Step 2: delegate_per (base layer, targeting TEE validator)
    // Delegation PDAs derived from permission PDAs
    const [bufferTable] = deriveDelegateBufferPda(permissionTable, PERMISSION_PROGRAM_ID);
    const [delegationRecordTable] = deriveDelegationRecordPda(permissionTable);
    const [delegationMetadataTable] = deriveDelegationMetadataPda(permissionTable);
    const [bufferRound] = deriveDelegateBufferPda(permissionRound, PERMISSION_PROGRAM_ID);
    const [delegationRecordRound] = deriveDelegationRecordPda(permissionRound);
    const [delegationMetadataRound] = deriveDelegationMetadataPda(permissionRound);

    const delegatePerIx = new TransactionInstruction({
      programId: BACCARAT_PROGRAM_ID,
      keys: [
        { pubkey: publicKey, isSigner: true, isWritable: true },
        { pubkey: tablePda, isSigner: false, isWritable: true },
        { pubkey: roundPda, isSigner: false, isWritable: true },
        { pubkey: permissionTable, isSigner: false, isWritable: true },
        { pubkey: permissionRound, isSigner: false, isWritable: true },
        { pubkey: bufferTable, isSigner: false, isWritable: true },
        { pubkey: delegationRecordTable, isSigner: false, isWritable: true },
        { pubkey: delegationMetadataTable, isSigner: false, isWritable: true },
        { pubkey: bufferRound, isSigner: false, isWritable: true },
        { pubkey: delegationRecordRound, isSigner: false, isWritable: true },
        { pubkey: delegationMetadataRound, isSigner: false, isWritable: true },
        { pubkey: PERMISSION_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: BACCARAT_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: DELEGATION_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: teeValidator, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([
        getDiscriminator("delegate_per"),
        encodeBigUint64LE(tableId),
      ]),
    });

    const delegatePerTx = new Transaction().add(delegatePerIx);
    const delegateSig = await sendTransaction(delegatePerTx, connection);
    await connection.confirmTransaction(delegateSig, "confirmed");
    console.log("[baccarat] delegate_per tx:", delegateSig);
    showTxSuccess(delegateSig, "Table delegated to PER (TEE)!");
  }, [publicKey, tableId, connection, sendTransaction]);

  const delegateTable = useCallback(async () => {
    if (!publicKey || !connected || !tableId) return;
    if (!isProgramDeployed) return;

    try {
      if (usePer) {
        try {
          await delegatePerPath();
        } catch (perErr) {
          console.error("[baccarat] PER delegation failed, falling back to ER:", perErr);
          showTxError(perErr);
          fallbackToEr();
          await delegateErPath();
        }
      } else {
        await delegateErPath();
      }

      setState((s) => ({ ...s, isDelegated: true, needsDelegation: false }));
      await fetchState();
    } catch (err) {
      showTxError(err);
      setState((s) => ({ ...s, needsDelegation: true }));
    }
  }, [publicKey, connected, tableId, isProgramDeployed, usePer, delegatePerPath, delegateErPath, fallbackToEr, fetchState]);

  // -----------------------------------------------------------------------
  // Start game — base layer: start_game + delegate to ER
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
          table: s.table ? { ...s.table, state: BaccaratTableState.Active } : null,
          phase: RoundPhase.Idle,
        }));
        showTxSuccess("mock-start-" + Date.now(), "Game started!");
        return;
      }

      // Step 1: start_game on base layer (creates Round PDA)
      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);

      const startIx = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
          { pubkey: roundPda, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([
          getDiscriminator("start_game"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const startTx = new Transaction().add(startIx);
      const startSig = await sendTransaction(startTx, connection);
      await connection.confirmTransaction(startSig, "confirmed");
      console.log("[baccarat] start_game tx:", startSig);
      showTxSuccess(startSig, "Game started!");

      // Step 2: Delegate to ER
      await delegateTable();
    } catch (err) {
      showTxError(err);
      setState((s) => ({ ...s, needsDelegation: !s.isDelegated }));
    } finally {
      actionInProgressRef.current = false;
    }
  }, [publicKey, connected, connection, sendTransaction, tableId, isProgramDeployed, delegateTable]);

  // -----------------------------------------------------------------------
  // Start round (ER) — Betting phase
  // -----------------------------------------------------------------------
  const startRound = useCallback(async () => {
    if (!state.table || state.table.state !== BaccaratTableState.Active) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) {
        const roundNumber = (state.table.roundCount ?? 0) + 1;
        const playerHands: PlayerHand[] = state.table.players.map((player) => ({
          player,
          cards: [],
          score: 0,
          action: PlayerAction.Waiting,
          outcome: null,
          betAmount: BigInt(0),
        }));

        setState((s) => ({
          ...s,
          round: {
            tableId: s.table!.tableId,
            roundNumber,
            phase: RoundPhase.Betting,
            playerHands,
            dealerHand: [],
            dealerScore: 0,
            decisionIndex: 0,
            vrfCount: 0,
            bump: 0,
          },
          phase: RoundPhase.Betting,
        }));
        showTxSuccess("mock-start-round-" + Date.now(), "Round started! Place your bets.");
        return;
      }

      if (!publicKey || !tableId) return;
      if (!state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER. Click 'Delegate to ER' to retry."));
        return;
      }

      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);

      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: false },
          { pubkey: roundPda, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([
          getDiscriminator("start_round"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await signAndSendRaw(tx, perConnection);
      showTxSuccess(sig, "Round started! Place your bets.", true);
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [state.table, state.isDelegated, publicKey, perConnection, signAndSendRaw, tableId, isProgramDeployed, fetchState]);

  // -----------------------------------------------------------------------
  // Place bet (ER) — during Betting phase
  // -----------------------------------------------------------------------
  const placeBet = useCallback(async (betAmount: bigint) => {
    if (!publicKey || !tableId || !state.round) return;
    if (state.phase !== RoundPhase.Betting) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) {
        await new Promise((r) => setTimeout(r, 500));
        setState((s) => {
          if (!s.round) return s;
          const idx = s.round.playerHands.findIndex(
            (h) => h.player.equals(publicKey)
          );
          if (idx === -1) return s;
          const hands = [...s.round.playerHands];
          hands[idx] = { ...hands[idx], betAmount };
          return {
            ...s,
            round: { ...s.round, playerHands: hands },
          };
        });
        showTxSuccess("mock-bet-" + Date.now(), "Bet placed!");
        return;
      }

      if (!state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER."));
        return;
      }

      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);

      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: false },
          { pubkey: roundPda, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([
          getDiscriminator("place_bet"),
          encodeBigUint64LE(tableId),
          encodeBigUint64LE(betAmount),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await signAndSendRaw(tx, perConnection);
      showTxSuccess(sig, "Bet placed!", true);
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [publicKey, tableId, state.round, state.phase, state.isDelegated, perConnection, signAndSendRaw, isProgramDeployed, fetchState]);

  // -----------------------------------------------------------------------
  // Deal cards (ER) — host triggers after all bets placed
  // -----------------------------------------------------------------------
  const dealCards = useCallback(async () => {
    if (!publicKey || !tableId || !state.round) return;
    if (state.phase !== RoundPhase.Betting) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) {
        // Mock dealing
        const playerHands: PlayerHand[] = (state.round?.playerHands ?? []).map((h) => {
          const c1 = randomCard();
          const c2 = randomCard();
          const score = baccaratHandScore([c1.rank, c2.rank]);
          return { ...h, cards: [c1, c2], score };
        });

        const d1 = randomCard();
        const d2 = randomCard();
        const dealerScore = baccaratHandScore([d1.rank, d2.rank]);

        const dealerNatural = dealerScore >= 8;
        const anyPlayerNatural = playerHands.some((h) => h.score >= 8);

        if (dealerNatural || anyPlayerNatural) {
          const resolvedHands = playerHands.map((h) => ({
            ...h,
            action: PlayerAction.Stand,
          }));
          setState((s) => ({
            ...s,
            round: s.round ? {
              ...s.round,
              playerHands: resolvedHands,
              dealerHand: [d1, d2],
              dealerScore,
              phase: RoundPhase.Revealing,
            } : null,
            phase: RoundPhase.Revealing,
          }));
        } else {
          setState((s) => ({
            ...s,
            round: s.round ? {
              ...s.round,
              playerHands,
              dealerHand: [d1, d2],
              dealerScore,
              phase: RoundPhase.PlayerDecisions,
              decisionIndex: 0,
            } : null,
            phase: RoundPhase.PlayerDecisions,
          }));
        }
        showTxSuccess("mock-deal-" + Date.now(), "Cards dealt!");
        return;
      }

      if (!state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER."));
        return;
      }

      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
      const [programIdentity] = deriveProgramIdentityPda(BACCARAT_PROGRAM_ID);

      const vrfQueue = DEFAULT_EPHEMERAL_QUEUE;
      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
          { pubkey: roundPda, isSigner: false, isWritable: true },
          { pubkey: vrfQueue, isSigner: false, isWritable: true },
          { pubkey: programIdentity, isSigner: false, isWritable: false },
          { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
          { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([
          getDiscriminator("deal_cards"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await signAndSendRaw(tx, perConnection);
      showTxSuccess(sig, "Dealing cards...", true);
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [publicKey, tableId, state.round, state.phase, state.isDelegated, perConnection, signAndSendRaw, isProgramDeployed, fetchState]);

  // -----------------------------------------------------------------------
  // Player decide — Draw or Stand (ER)
  // -----------------------------------------------------------------------
  const playerDecide = useCallback(
    async (action: PlayerAction.Draw | PlayerAction.Stand) => {
      if (!publicKey || !state.round || state.phase !== RoundPhase.PlayerDecisions) return;
      if (actionInProgressRef.current) return;
      actionInProgressRef.current = true;

      try {
        if (!isProgramDeployed) {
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
              i === idx ? { ...h, cards: updatedCards, score: newScore, action } : h
            );

            const nextIdx = idx + 1;
            const allDecided = nextIdx >= s.round.playerHands.length;

            if (allDecided) {
              let dealerCards = [...s.round.dealerHand];
              let dScore = s.round.dealerScore;

              // Simplified dealer draw: draw if score <= 5
              if (dScore <= 5) {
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
              round: { ...s.round, playerHands: updatedHands, decisionIndex: nextIdx },
            };
          });
          return;
        }

        if (!tableId || !state.isDelegated) {
          showTxError(new Error("Table must be delegated to ER."));
          return;
        }

        const actionByte = action === PlayerAction.Stand ? 0 : 1;
        const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
        const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
        const [programIdentity] = deriveProgramIdentityPda(BACCARAT_PROGRAM_ID);

        const vrfQueue = DEFAULT_EPHEMERAL_QUEUE;
        const ix = new TransactionInstruction({
          programId: BACCARAT_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: roundPda, isSigner: false, isWritable: true },
            { pubkey: vrfQueue, isSigner: false, isWritable: true },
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
        const sig = await signAndSendRaw(tx, perConnection);
        showTxSuccess(sig, action === PlayerAction.Draw ? "Drawing third card..." : "Standing!", true);
        await fetchState();
      } catch (err) {
        showTxError(err);
      } finally {
        actionInProgressRef.current = false;
      }
    },
    [publicKey, tableId, state.round, state.phase, state.isDelegated, perConnection, signAndSendRaw, isProgramDeployed, fetchState]
  );

  // -----------------------------------------------------------------------
  // Trigger dealer draw (ER) — when phase == DealerTurn
  // -----------------------------------------------------------------------
  const triggerDealerDraw = useCallback(async () => {
    if (!publicKey || !tableId || state.phase !== RoundPhase.DealerTurn) return;
    if (actionInProgressRef.current) return;
    actionInProgressRef.current = true;

    try {
      if (!isProgramDeployed) return;

      if (!state.isDelegated) {
        showTxError(new Error("Table must be delegated to ER."));
        return;
      }

      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);
      const [programIdentity] = deriveProgramIdentityPda(BACCARAT_PROGRAM_ID);

      const vrfQueue = DEFAULT_EPHEMERAL_QUEUE;
      const ix = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: tablePda, isSigner: false, isWritable: true },
          { pubkey: roundPda, isSigner: false, isWritable: true },
          { pubkey: vrfQueue, isSigner: false, isWritable: true },
          { pubkey: programIdentity, isSigner: false, isWritable: false },
          { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
          { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([
          getDiscriminator("trigger_dealer_draw"),
          encodeBigUint64LE(tableId),
        ]),
      });

      const tx = new Transaction().add(ix);
      const sig = await signAndSendRaw(tx, perConnection);
      showTxSuccess(sig, "Dealer drawing third card...", true);
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [publicKey, tableId, state.phase, state.isDelegated, perConnection, signAndSendRaw, isProgramDeployed, fetchState]);

  // Auto-trigger dealer draw when phase transitions to DealerTurn
  useEffect(() => {
    if (state.phase === RoundPhase.DealerTurn && isProgramDeployed && state.isDelegated) {
      triggerDealerDraw();
    }
  }, [state.phase, isProgramDeployed, state.isDelegated, triggerDealerDraw]);

  // -----------------------------------------------------------------------
  // Mock: Revealing → Resolved transition
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (state.phase !== RoundPhase.Revealing || !state.round) return;
    if (isProgramDeployed) return;

    const revealTime = 300 + state.round.dealerHand.length * 400 + 1000;

    const timer = setTimeout(() => {
      setState((s) => {
        if (!s.round || !s.table) return s;

        const dScore = s.round.dealerScore;

        const resolvedHands = s.round.playerHands.map((h) => {
          let outcome: RoundOutcome;
          if (h.score > dScore) outcome = RoundOutcome.Win;
          else if (h.score < dScore) outcome = RoundOutcome.Lose;
          else outcome = RoundOutcome.Tie;
          return { ...h, outcome };
        });

        // Update balances in mock
        const newBalances = [...s.table.balances];
        let newPot = s.table.pot;
        for (const h of resolvedHands) {
          const idx = s.table.players.findIndex((p) => p.equals(h.player));
          if (idx === -1) continue;
          if (h.outcome === RoundOutcome.Win) {
            newBalances[idx] = (newBalances[idx] ?? BigInt(0)) + h.betAmount;
            newPot -= h.betAmount;
          } else if (h.outcome === RoundOutcome.Lose) {
            newBalances[idx] = (newBalances[idx] ?? BigInt(0)) - h.betAmount;
            newPot += h.betAmount;
          }
        }

        const logEntry: RoundLogEntry = {
          roundNumber: s.round.roundNumber,
          dealerScore: dScore,
          playerResults: resolvedHands.map((h) => ({
            player: h.player,
            score: h.score,
            outcome: h.outcome!,
            betAmount: h.betAmount,
          })),
        };

        return {
          ...s,
          phase: RoundPhase.Resolved,
          round: { ...s.round, phase: RoundPhase.Resolved, playerHands: resolvedHands },
          table: { ...s.table, balances: newBalances, pot: newPot < BigInt(0) ? BigInt(0) : newPot },
          roundLog: [logEntry, ...s.roundLog].slice(0, 50),
        };
      });
    }, revealTime);

    return () => clearTimeout(timer);
  }, [state.phase, state.round, isProgramDeployed]);

  // -----------------------------------------------------------------------
  // Next round (ER) — reset round phase to Idle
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

      const conn = state.isDelegated ? perConnection : connection;
      const tx = new Transaction().add(ix);
      const sig = state.isDelegated
        ? await signAndSendRaw(tx, perConnection)
        : await sendTransaction(tx, connection);
      if (!state.isDelegated) await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, "Ready for next round!", state.isDelegated);
      await fetchState();
    } catch (err) {
      showTxError(err);
    } finally {
      actionInProgressRef.current = false;
    }
  }, [state.phase, state.isDelegated, publicKey, connection, perConnection, sendTransaction, signAndSendRaw, tableId, isProgramDeployed, fetchState]);

  // -----------------------------------------------------------------------
  // Undelegate + settle all — dual-path (PER or ER)
  // -----------------------------------------------------------------------
  const undelegateAndSettleAll = useCallback(async () => {
    if (!publicKey || !tableId) return;

    const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
    const [roundPda] = deriveBaccaratRoundPda(tableId, BACCARAT_PROGRAM_ID);

    let undelegateSig: string | null = null;
    if (state.isDelegated) {
      const MAGIC_PROGRAM_ADDRESS = new PublicKey("Magic11111111111111111111111111111111111111");
      const MAGIC_CONTEXT_ADDRESS = new PublicKey("MagicContext1111111111111111111111111111111");

      if (usePer) {
        // PER path: undelegate_per via Permission Program
        const [permissionTable] = derivePermissionPda(tablePda);
        const [permissionRound] = derivePermissionPda(roundPda);

        const undelegatePerIx = new TransactionInstruction({
          programId: BACCARAT_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: roundPda, isSigner: false, isWritable: true },
            { pubkey: permissionTable, isSigner: false, isWritable: true },
            { pubkey: permissionRound, isSigner: false, isWritable: true },
            { pubkey: PERMISSION_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: MAGIC_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
            { pubkey: MAGIC_CONTEXT_ADDRESS, isSigner: false, isWritable: true },
          ],
          data: Buffer.concat([
            getDiscriminator("undelegate_per"),
            encodeBigUint64LE(tableId),
          ]),
        });

        const undelegateTx = new Transaction().add(undelegatePerIx);
        undelegateSig = await signAndSendRaw(undelegateTx, perConnection);
        console.log("[baccarat settle] undelegate_per tx:", undelegateSig);
        showTxSuccess(undelegateSig, "undelegate_per — UNDELEGATION TX (PER)");
      } else {
        // ER path: standard undelegate_table
        const undelegateIx = new TransactionInstruction({
          programId: BACCARAT_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: tablePda, isSigner: false, isWritable: true },
            { pubkey: roundPda, isSigner: false, isWritable: true },
            { pubkey: MAGIC_PROGRAM_ADDRESS, isSigner: false, isWritable: false },
            { pubkey: MAGIC_CONTEXT_ADDRESS, isSigner: false, isWritable: true },
          ],
          data: Buffer.concat([
            getDiscriminator("undelegate_table"),
            encodeBigUint64LE(tableId),
          ]),
        });

        const undelegateTx = new Transaction().add(undelegateIx);
        undelegateSig = await signAndSendRaw(undelegateTx, perConnection);
        console.log("[baccarat settle] undelegate_table tx:", undelegateSig);
        showTxSuccess(undelegateSig, "undelegate_table — UNDELEGATION TX");
      }

      await new Promise((r) => setTimeout(r, 3000));
      setState((s) => ({ ...s, isDelegated: false }));
    }

    // Settle all players via API
    await settleCredits(publicKey.toBase58(), tableId.toString());

    // Optionally close permission PDAs after PER settle
    if (usePer && state.isDelegated) {
      try {
        const [permissionTable] = derivePermissionPda(tablePda);
        const [permissionRound] = derivePermissionPda(roundPda);

        // Fetch bumps from base layer (table/round may still exist)
        const tableAccount = await connection.getAccountInfo(tablePda);
        const roundAccount = await connection.getAccountInfo(roundPda);

        if (tableAccount && roundAccount) {
          const table = parseBaccaratTable(tableAccount.data as Buffer);
          const round = parseBaccaratRound(roundAccount.data as Buffer);

          const closePermIx = new TransactionInstruction({
            programId: BACCARAT_PROGRAM_ID,
            keys: [
              { pubkey: publicKey, isSigner: true, isWritable: true },
              { pubkey: tablePda, isSigner: false, isWritable: false },
              { pubkey: roundPda, isSigner: false, isWritable: false },
              { pubkey: permissionTable, isSigner: false, isWritable: true },
              { pubkey: permissionRound, isSigner: false, isWritable: true },
              { pubkey: PERMISSION_PROGRAM_ID, isSigner: false, isWritable: false },
            ],
            data: Buffer.concat([
              getDiscriminator("close_permissions"),
              encodeBigUint64LE(tableId),
              Buffer.from([table.bump]),
              Buffer.from([round.bump]),
            ]),
          });

          const closePermTx = new Transaction().add(closePermIx);
          const closeSig = await sendTransaction(closePermTx, connection);
          await connection.confirmTransaction(closeSig, "confirmed");
          console.log("[baccarat settle] close_permissions tx:", closeSig);
        }
      } catch (closeErr) {
        console.warn("[baccarat] close_permissions failed (non-critical):", closeErr);
      }
    }

    const settleSig = undelegateSig ?? "settled-via-api";
    console.log("[baccarat settle] Credits settled for all players via API");
    showTxSuccess("settle-complete", "settle — Credits settled for all players");
    setState((s) => ({ ...s, settleSignature: settleSig }));
    await fetchState();
  }, [publicKey, tableId, perConnection, connection, sendTransaction, signAndSendRaw, state.isDelegated, usePer, fetchState]);

  // -----------------------------------------------------------------------
  // Finish game (ER) + undelegate + settle
  // -----------------------------------------------------------------------
  const endGame = useCallback(async () => {
    if (!publicKey || !connected || !tableId || !state.table) return;
    if (state.table.state !== BaccaratTableState.Active) return;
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
            ? { ...s.table, state: BaccaratTableState.Finished, settled: s.table.settled.map(() => true) }
            : null,
          settling: false,
          settleSignature: mockSig,
        }));
        showTxSuccess(mockSig, "Game ended! Credits settled.");
        return;
      }

      // Step 1: finish_game on ER
      const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
      const finishIx = new TransactionInstruction({
        programId: BACCARAT_PROGRAM_ID,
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
        ? await signAndSendRaw(tx, perConnection)
        : await sendTransaction(tx, connection);
      if (!state.isDelegated) await connection.confirmTransaction(sig, "confirmed");
      console.log("[baccarat] finish_game tx:", sig);
      showTxSuccess(sig, "finish_game — Game ended on-chain", state.isDelegated);

      // Step 2 + 3: Undelegate + settle all
      await undelegateAndSettleAll();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, settling: false }));
    }
  }, [publicKey, connected, connection, perConnection, sendTransaction, signAndSendRaw, tableId, state.table, state.isDelegated, isProgramDeployed, undelegateAndSettleAll]);

  // Cash out — for Finished screen (pot==0 auto-finish)
  const cashOut = useCallback(async () => {
    if (!publicKey || !connected || !tableId || !state.table) return;
    if (state.table.state !== BaccaratTableState.Finished) return;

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

  // -----------------------------------------------------------------------
  // VRF callback timeout detector — re-fetch state if VRF takes too long
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (!isProgramDeployed) return;
    const isVrfPhase =
      state.phase === RoundPhase.Dealing || state.phase === RoundPhase.DealerTurn;
    if (!isVrfPhase) return;

    const timeoutMs = usePer ? 15_000 : 10_000;
    const timer = setTimeout(() => {
      console.warn(`[baccarat] VRF callback timeout (${timeoutMs}ms) in phase ${state.phase}, re-fetching state`);
      fetchState();
    }, timeoutMs);

    return () => clearTimeout(timer);
  }, [state.phase, isProgramDeployed, usePer, fetchState]);

  return {
    ...state,
    usePer,
    teeError,
    startGame,
    startRound,
    placeBet,
    dealCards,
    playerDecide,
    triggerDealerDraw,
    nextRound,
    endGame,
    cashOut,
    delegateTable,
    refetch: fetchState,
  };
}
