"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
} from "@solana/web3.js";
import {
  LOTTERY_PROGRAM_ID,
  LOTTERY_TICKET_PRICE,
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOTTERY_DRAW_INTERVAL_SECONDS,
  GAME_MINT,
  TOKEN_2022_PROGRAM_ID,
  GAME_TOKEN_DECIMALS,
} from "@/constants";
import {
  DrawState,
  DrawPhase,
  Ticket,
  parseDrawState,
  parseTicket,
  deriveDrawStatePda,
  deriveTicketPda,
  derivePoolVaultPda,
  deriveTreasuryVaultPda,
  deriveReserveVaultPda,
  deriveVaultConfigPda,
  deriveVaultAuthorityPda,
} from "@/idl/lottery";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

const GAME_UNIT = 10 ** GAME_TOKEN_DECIMALS;
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";

const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");

function deriveProgramIdentityPda(programId: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("identity")],
    programId
  );
}

// ---------------------------------------------------------------------------
// Mock / simulated state for development (before program deployment)
// ---------------------------------------------------------------------------

function createMockDrawState(drawId: number): DrawState {
  const now = Math.floor(Date.now() / 1000);
  // Next draw at the next 5-minute boundary
  const drawTimestamp = now - (now % LOTTERY_DRAW_INTERVAL_SECONDS) + LOTTERY_DRAW_INTERVAL_SECONDS;

  return {
    drawId: BigInt(drawId),
    drawTimestamp,
    ticketCount: BigInt(0),
    prizePool: BigInt(0),
    winningNumbers: null,
    state: DrawPhase.Open,
    bump: 0,
  };
}

const MOCK_PREVIOUS_DRAW: DrawState = {
  drawId: BigInt(1041),
  drawTimestamp: Math.floor(Date.now() / 1000) - LOTTERY_DRAW_INTERVAL_SECONDS,
  ticketCount: BigInt(124),
  prizePool: BigInt(12.4 * GAME_UNIT),
  winningNumbers: [3, 11, 22, 35, 41, 47, 18],
  state: DrawPhase.Claiming,
  bump: 0,
};

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface LotteryState {
  currentDraw: DrawState | null;
  previousDraw: DrawState | null;
  myTickets: Ticket[];
  /** Actual $GAME token balance of the shared pool vault (includes rollover). */
  poolVaultBalance: bigint;
  loading: boolean;
  buying: boolean;
  triggering: boolean;
  claiming: boolean;
}

export function useLottery() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction, connected } = useWallet();

  const [state, setState] = useState<LotteryState>({
    currentDraw: null,
    previousDraw: null,
    myTickets: [],
    poolVaultBalance: BigInt(0),
    loading: true,
    buying: false,
    triggering: false,
    claiming: false,
  });

  const subscriptionRef = useRef<number | null>(null);
  // Map: "drawId:numbers" → on-chain ticket index (for claim_prize)
  const ticketIndexMap = useRef<Map<string, bigint>>(new Map());
  const isProgramDeployed = !LOTTERY_PROGRAM_ID.equals(PublicKey.default);

  // -----------------------------------------------------------------------
  // Fetch draw state
  // -----------------------------------------------------------------------
  const fetchDrawState = useCallback(async () => {
    if (!isProgramDeployed) {
      // Use mock data in development
      setState((s) => ({
        ...s,
        currentDraw: createMockDrawState(1042),
        previousDraw: MOCK_PREVIOUS_DRAW,
        loading: false,
      }));
      return;
    }

    try {
      // Scan draw IDs to find the latest open draw and most recent drawing/claiming draw
      let latestDraw: DrawState | null = null;
      let previousDraw: DrawState | null = null;

      for (let id = 1; id <= 10000; id++) {
        const drawId = BigInt(id);
        const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
        const accountInfo = await connection.getAccountInfo(drawPda);

        if (!accountInfo) break; // No more draws

        const drawState = parseDrawState(accountInfo.data as Buffer);

        if (drawState.state === DrawPhase.Open) {
          latestDraw = drawState;
        } else if (drawState.state === DrawPhase.Drawing || drawState.state === DrawPhase.Claiming) {
          previousDraw = drawState;
        }
      }

      // Fetch the actual $GAME token balance of the pool vault
      let poolVaultBalance = BigInt(0);
      try {
        const [poolVaultPda] = derivePoolVaultPda(LOTTERY_PROGRAM_ID);
        const tokenBalance = await connection.getTokenAccountBalance(poolVaultPda);
        poolVaultBalance = BigInt(tokenBalance.value.amount);
      } catch {
        // Pool vault may not exist yet
      }

      setState((s) => ({
        ...s,
        currentDraw: latestDraw,
        previousDraw,
        poolVaultBalance,
        loading: false,
      }));
    } catch (err) {
      console.error("Failed to fetch draw state:", err);
      setState((s) => ({ ...s, loading: false }));
    }
  }, [connection, isProgramDeployed]);

  // -----------------------------------------------------------------------
  // Fetch user's tickets via getProgramAccounts
  // -----------------------------------------------------------------------
  const fetchMyTickets = useCallback(async () => {
    if (!isProgramDeployed || !publicKey) {
      setState((s) => ({ ...s, myTickets: [] }));
      return;
    }

    try {
      // Ticket account size: 8 (disc) + 8 (draw_id) + 32 (owner) + 6 (numbers) + 1 (claimed) + 1 (bump) = 56
      const accounts = await connection.getProgramAccounts(LOTTERY_PROGRAM_ID, {
        filters: [
          { dataSize: 56 },
          { memcmp: { offset: 16, bytes: publicKey.toBase58() } },
        ],
      });

      const tickets: Ticket[] = [];
      ticketIndexMap.current.clear();

      for (const { pubkey, account } of accounts) {
        const ticket = parseTicket(account.data as Buffer);
        tickets.push(ticket);

        // Find the ticket index by brute-forcing PDA derivation (local, no RPC)
        for (let i = 0; i < 10000; i++) {
          const [pda] = deriveTicketPda(ticket.drawId, BigInt(i), LOTTERY_PROGRAM_ID);
          if (pda.equals(pubkey)) {
            const key = `${ticket.drawId}:${ticket.numbers.join(",")}`;
            ticketIndexMap.current.set(key, BigInt(i));
            break;
          }
        }
      }

      // Sort by Draw # descending (newest draw first)
      tickets.sort((a, b) => Number(b.drawId - a.drawId));

      setState((s) => ({ ...s, myTickets: tickets }));
    } catch (err) {
      console.error("Failed to fetch tickets:", err);
    }
  }, [connection, publicKey, isProgramDeployed]);

  // -----------------------------------------------------------------------
  // Initial fetch & real-time subscriptions
  // -----------------------------------------------------------------------
  useEffect(() => {
    fetchDrawState();
    fetchMyTickets();
  }, [fetchDrawState, fetchMyTickets]);

  // Subscribe to current draw PDA for real-time on-chain updates
  useEffect(() => {
    if (!isProgramDeployed || !state.currentDraw) {
      if (subscriptionRef.current !== null) {
        connection.removeAccountChangeListener(subscriptionRef.current);
        subscriptionRef.current = null;
      }
      return;
    }

    const [drawPda] = deriveDrawStatePda(state.currentDraw.drawId, LOTTERY_PROGRAM_ID);
    const subId = connection.onAccountChange(
      drawPda,
      () => { fetchDrawState(); },
      "confirmed"
    );

    if (subscriptionRef.current !== null) {
      connection.removeAccountChangeListener(subscriptionRef.current);
    }
    subscriptionRef.current = subId;

    return () => {
      connection.removeAccountChangeListener(subId);
      subscriptionRef.current = null;
    };
  }, [connection, state.currentDraw?.drawId, isProgramDeployed, fetchDrawState]);

  // Poll every 3s when previous draw is in Drawing state (waiting for VRF callback)
  useEffect(() => {
    if (!state.previousDraw || state.previousDraw.state !== DrawPhase.Drawing) return;

    const interval = setInterval(() => { fetchDrawState(); }, 3000);
    return () => clearInterval(interval);
  }, [state.previousDraw?.state, state.previousDraw?.drawId, fetchDrawState]);

  // -----------------------------------------------------------------------
  // Buy ticket
  // -----------------------------------------------------------------------
  const buyTicket = useCallback(
    async (numbers: number[]) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }

      if (numbers.length !== LOTTERY_NUMBERS_COUNT) {
        showTxError(new Error(`Select exactly ${LOTTERY_NUMBERS_COUNT} numbers`));
        return;
      }

      const sorted = [...numbers].sort((a, b) => a - b);
      const unique = new Set(sorted);
      if (unique.size !== LOTTERY_NUMBERS_COUNT) {
        showTxError(new Error("Numbers must be unique"));
        return;
      }
      if (sorted.some((n) => n < 1 || n > LOTTERY_MAX_NUMBER)) {
        showTxError(new Error(`Numbers must be between 1 and ${LOTTERY_MAX_NUMBER}`));
        return;
      }

      setState((s) => ({ ...s, buying: true }));

      try {
        if (!isProgramDeployed) {
          // Simulate ticket purchase in dev mode
          await new Promise((r) => setTimeout(r, 1500));
          const mockTicket: Ticket = {
            drawId: state.currentDraw?.drawId ?? BigInt(1042),
            owner: publicKey,
            numbers: sorted,
            claimed: false,
            bump: 0,
          };
          setState((s) => ({
            ...s,
            buying: false,
            myTickets: [...s.myTickets, mockTicket],
            currentDraw: s.currentDraw
              ? {
                  ...s.currentDraw,
                  ticketCount: s.currentDraw.ticketCount + BigInt(1),
                  prizePool:
                    s.currentDraw.prizePool +
                    BigInt(Math.floor(LOTTERY_TICKET_PRICE * 0.7)),
                }
              : null,
          }));
          showTxSuccess("mock-tx-" + Date.now(), "Ticket purchased!");
          return;
        }

        const drawId = state.currentDraw?.drawId ?? BigInt(1);
        const ticketIndex = state.currentDraw?.ticketCount ?? BigInt(0);

        const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
        const [ticketPda] = deriveTicketPda(drawId, ticketIndex, LOTTERY_PROGRAM_ID);
        const [poolVaultPda] = derivePoolVaultPda(LOTTERY_PROGRAM_ID);
        const [treasuryVaultPda] = deriveTreasuryVaultPda(LOTTERY_PROGRAM_ID);
        const [reserveVaultPda] = deriveReserveVaultPda(LOTTERY_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        // Build buy_ticket instruction
        const discriminator = new Uint8Array([
          11, 24, 17, 193, 168, 116, 164, 169,
        ]);
        const drawIdBuf = u64ToLeBytes(drawId);
        const numbersBuf = new Uint8Array(sorted);

        const instructionData = Buffer.from([...discriminator, ...drawIdBuf, ...numbersBuf]);

        const ix = new TransactionInstruction({
          programId: LOTTERY_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: drawPda, isSigner: false, isWritable: true },
            { pubkey: ticketPda, isSigner: false, isWritable: true },
            { pubkey: GAME_MINT, isSigner: false, isWritable: false },
            { pubkey: payerGameAta, isSigner: false, isWritable: true },
            { pubkey: poolVaultPda, isSigner: false, isWritable: true },
            { pubkey: treasuryVaultPda, isSigner: false, isWritable: true },
            { pubkey: reserveVaultPda, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: instructionData,
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Ticket purchased!");

        // Refresh state
        await fetchDrawState();
        await fetchMyTickets();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, buying: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.currentDraw, isProgramDeployed, fetchDrawState, fetchMyTickets]
  );

  // -----------------------------------------------------------------------
  // Buy multiple tickets (batched transactions)
  // -----------------------------------------------------------------------
  const MAX_TICKETS_PER_TX = 10;

  const buyMultipleTickets = useCallback(
    async (ticketNumbers: number[][]) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }

      // Validate all tickets
      for (let i = 0; i < ticketNumbers.length; i++) {
        const nums = ticketNumbers[i];
        if (nums.length !== LOTTERY_NUMBERS_COUNT) {
          showTxError(new Error(`Ticket ${i + 1}: select exactly ${LOTTERY_NUMBERS_COUNT} numbers`));
          return;
        }
        const sorted = [...nums].sort((a, b) => a - b);
        const unique = new Set(sorted);
        if (unique.size !== LOTTERY_NUMBERS_COUNT) {
          showTxError(new Error(`Ticket ${i + 1}: numbers must be unique`));
          return;
        }
        if (sorted.some((n) => n < 1 || n > LOTTERY_MAX_NUMBER)) {
          showTxError(new Error(`Ticket ${i + 1}: numbers must be between 1 and ${LOTTERY_MAX_NUMBER}`));
          return;
        }
      }

      setState((s) => ({ ...s, buying: true }));

      try {
        if (!isProgramDeployed) {
          // Simulate batch purchase in dev mode
          await new Promise((r) => setTimeout(r, 800 + ticketNumbers.length * 200));
          const drawId = state.currentDraw?.drawId ?? BigInt(1042);
          const newTickets: Ticket[] = ticketNumbers.map((nums) => ({
            drawId,
            owner: publicKey,
            numbers: [...nums].sort((a, b) => a - b),
            claimed: false,
            bump: 0,
          }));
          setState((s) => ({
            ...s,
            buying: false,
            myTickets: [...s.myTickets, ...newTickets],
            currentDraw: s.currentDraw
              ? {
                  ...s.currentDraw,
                  ticketCount:
                    s.currentDraw.ticketCount + BigInt(ticketNumbers.length),
                  prizePool:
                    s.currentDraw.prizePool +
                    BigInt(
                      Math.floor(
                        LOTTERY_TICKET_PRICE * 0.7 * ticketNumbers.length
                      )
                    ),
                }
              : null,
          }));
          showTxSuccess(
            "mock-multi-tx-" + Date.now(),
            `${ticketNumbers.length} tickets purchased!`
          );
          return;
        }

        // Real on-chain batched purchase
        const drawId = state.currentDraw?.drawId ?? BigInt(1);

        // Fetch fresh draw state to get accurate ticket count
        const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
        const freshDrawAccount = await connection.getAccountInfo(drawPda);
        let baseTicketIndex: bigint;
        if (freshDrawAccount) {
          const freshDraw = parseDrawState(freshDrawAccount.data as Buffer);
          baseTicketIndex = freshDraw.ticketCount;
        } else {
          baseTicketIndex = state.currentDraw?.ticketCount ?? BigInt(0);
        }

        const [poolVaultPda] = derivePoolVaultPda(LOTTERY_PROGRAM_ID);
        const [treasuryVaultPda] = deriveTreasuryVaultPda(LOTTERY_PROGRAM_ID);
        const [reserveVaultPda] = deriveReserveVaultPda(LOTTERY_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        // Anchor discriminator for "buy_ticket"
        const discriminator = new Uint8Array([
          11, 24, 17, 193, 168, 116, 164, 169,
        ]);
        const drawIdBuf = u64ToLeBytes(drawId);

        let purchased = 0;

        // Process in batches
        for (let batchStart = 0; batchStart < ticketNumbers.length; batchStart += MAX_TICKETS_PER_TX) {
          const batchEnd = Math.min(batchStart + MAX_TICKETS_PER_TX, ticketNumbers.length);
          const batch = ticketNumbers.slice(batchStart, batchEnd);

          const tx = new Transaction();

          for (let j = 0; j < batch.length; j++) {
            const sorted = [...batch[j]].sort((a, b) => a - b);
            const ticketIndex = baseTicketIndex + BigInt(batchStart + j);
            const [ticketPda] = deriveTicketPda(drawId, ticketIndex, LOTTERY_PROGRAM_ID);

            const numbersBuf = new Uint8Array(sorted);
            const instructionData = Buffer.from([
              ...discriminator,
              ...drawIdBuf,
              ...numbersBuf,
            ]);

            tx.add(
              new TransactionInstruction({
                programId: LOTTERY_PROGRAM_ID,
                keys: [
                  { pubkey: publicKey, isSigner: true, isWritable: true },
                  { pubkey: drawPda, isSigner: false, isWritable: true },
                  { pubkey: ticketPda, isSigner: false, isWritable: true },
                  { pubkey: GAME_MINT, isSigner: false, isWritable: false },
                  { pubkey: payerGameAta, isSigner: false, isWritable: true },
                  { pubkey: poolVaultPda, isSigner: false, isWritable: true },
                  { pubkey: treasuryVaultPda, isSigner: false, isWritable: true },
                  { pubkey: reserveVaultPda, isSigner: false, isWritable: true },
                  { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
                  { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
                ],
                data: instructionData,
              })
            );
          }

          try {
            const sig = await sendTransaction(tx, connection);
            await connection.confirmTransaction(sig, "confirmed");
            purchased += batch.length;
          } catch (batchErr) {
            // Partial failure: report what succeeded and stop
            if (purchased > 0) {
              showTxSuccess(
                "partial-" + Date.now(),
                `${purchased} of ${ticketNumbers.length} tickets purchased. Batch ${Math.floor(batchStart / MAX_TICKETS_PER_TX) + 1} failed.`
              );
            }
            showTxError(batchErr);
            await fetchDrawState();
            await fetchMyTickets();
            return;
          }
        }

        showTxSuccess(
          "multi-tx-" + Date.now(),
          `${purchased} tickets purchased!`
        );
        await fetchDrawState();
        await fetchMyTickets();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, buying: false }));
      }
    },
    [
      publicKey,
      connected,
      connection,
      sendTransaction,
      state.currentDraw,
      isProgramDeployed,
      fetchDrawState,
      fetchMyTickets,
    ]
  );

  // -----------------------------------------------------------------------
  // Trigger draw (permissionless — anyone can call after draw_timestamp)
  // -----------------------------------------------------------------------
  const triggerDraw = useCallback(async () => {
    if (!publicKey || !connected) {
      showTxError(new Error("Wallet not connected"));
      return;
    }

    setState((s) => ({ ...s, triggering: true }));

    try {
      if (!isProgramDeployed) {
        await new Promise((r) => setTimeout(r, 2000));
        // Simulate draw result
        const winningNumbers = generateMockWinningNumbers();
        setState((s) => ({
          ...s,
          triggering: false,
          previousDraw: s.currentDraw
            ? { ...s.currentDraw, winningNumbers, state: DrawPhase.Claiming }
            : null,
          currentDraw: createMockDrawState(
            Number(s.currentDraw?.drawId ?? BigInt(1042)) + 1
          ),
        }));
        showTxSuccess("mock-trigger-" + Date.now(), "Draw triggered!");
        return;
      }

      const drawId = state.currentDraw?.drawId ?? BigInt(1);
      const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
      const [programIdentity] = deriveProgramIdentityPda(LOTTERY_PROGRAM_ID);

      const discriminator = new Uint8Array([
        121, 238, 5, 71, 167, 160, 211, 124,
      ]);
      const drawIdBuf = u64ToLeBytes(drawId);

      const triggerIx = new TransactionInstruction({
        programId: LOTTERY_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: drawPda, isSigner: false, isWritable: true },
          { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
          { pubkey: programIdentity, isSigner: false, isWritable: false },
          { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
          { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([...discriminator, ...drawIdBuf]),
      });

      // Also initialize the next draw in the same transaction
      const nextDrawId = drawId + BigInt(1);
      const nextDrawTimestamp = Math.floor(Date.now() / 1000) + LOTTERY_DRAW_INTERVAL_SECONDS;
      const [nextDrawPda] = deriveDrawStatePda(nextDrawId, LOTTERY_PROGRAM_ID);

      const initDiscriminator = new Uint8Array([
        132, 251, 146, 199, 134, 119, 21, 221,
      ]);
      const nextDrawIdBuf = u64ToLeBytes(nextDrawId);
      const timestampBuf = i64ToLeBytes(BigInt(nextDrawTimestamp));

      const initIx = new TransactionInstruction({
        programId: LOTTERY_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: nextDrawPda, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([...initDiscriminator, ...nextDrawIdBuf, ...timestampBuf]),
      });

      const tx = new Transaction().add(triggerIx).add(initIx);
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, "Draw triggered!");
      await fetchDrawState();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, triggering: false }));
    }
  }, [publicKey, connected, connection, sendTransaction, state.currentDraw, isProgramDeployed, fetchDrawState]);

  // -----------------------------------------------------------------------
  // Claim prize
  // -----------------------------------------------------------------------
  const claimPrize = useCallback(
    async (ticket: Ticket) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }

      setState((s) => ({ ...s, claiming: true }));

      try {
        if (!isProgramDeployed) {
          await new Promise((r) => setTimeout(r, 1500));
          setState((s) => ({
            ...s,
            claiming: false,
            myTickets: s.myTickets.map((t) =>
              t.numbers.join(",") === ticket.numbers.join(",")
                ? { ...t, claimed: true }
                : t
            ),
          }));
          showTxSuccess("mock-claim-" + Date.now(), "Prize claimed!");
          return;
        }

        // Build claim_prize instruction
        const drawId = ticket.drawId;
        const key = `${drawId}:${ticket.numbers.join(",")}`;
        const ticketIdx = ticketIndexMap.current.get(key) ?? BigInt(0);
        const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
        const [ticketPda] = deriveTicketPda(drawId, ticketIdx, LOTTERY_PROGRAM_ID);
        const [vaultConfigPda] = deriveVaultConfigPda(LOTTERY_PROGRAM_ID);
        const [vaultAuthorityPda] = deriveVaultAuthorityPda(LOTTERY_PROGRAM_ID);
        const [poolVaultPda] = derivePoolVaultPda(LOTTERY_PROGRAM_ID);
        const payerGameAta = getAssociatedTokenAddressSync(
          GAME_MINT, publicKey, false, TOKEN_2022_PROGRAM_ID
        );

        const discriminator = new Uint8Array([
          157, 233, 139, 121, 246, 62, 234, 235,
        ]);
        const drawIdBuf = u64ToLeBytes(drawId);
        const ticketIdxBuf = u64ToLeBytes(ticketIdx);

        const ix = new TransactionInstruction({
          programId: LOTTERY_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: drawPda, isSigner: false, isWritable: false },
            { pubkey: ticketPda, isSigner: false, isWritable: true },
            { pubkey: vaultConfigPda, isSigner: false, isWritable: false },
            { pubkey: vaultAuthorityPda, isSigner: false, isWritable: false },
            { pubkey: GAME_MINT, isSigner: false, isWritable: false },
            { pubkey: payerGameAta, isSigner: false, isWritable: true },
            { pubkey: poolVaultPda, isSigner: false, isWritable: true },
            { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.from([...discriminator, ...drawIdBuf, ...ticketIdxBuf]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Prize claimed!");
        await fetchDrawState();
        await fetchMyTickets();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, claiming: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, isProgramDeployed, fetchDrawState, fetchMyTickets]
  );

  // -----------------------------------------------------------------------
  // Initialize draw (create the first draw or next draw)
  // -----------------------------------------------------------------------
  const initializeDraw = useCallback(async () => {
    if (!publicKey || !connected) {
      showTxError(new Error("Wallet not connected"));
      return;
    }

    setState((s) => ({ ...s, buying: true }));

    try {
      // Find the next draw ID by scanning
      let nextId = BigInt(1);
      for (let id = 1; id <= 10000; id++) {
        const [drawPda] = deriveDrawStatePda(BigInt(id), LOTTERY_PROGRAM_ID);
        const accountInfo = await connection.getAccountInfo(drawPda);
        if (!accountInfo) {
          nextId = BigInt(id);
          break;
        }
        nextId = BigInt(id + 1);
      }

      const now = Math.floor(Date.now() / 1000);
      const drawTimestamp = now - (now % LOTTERY_DRAW_INTERVAL_SECONDS) + LOTTERY_DRAW_INTERVAL_SECONDS;

      const [drawPda] = deriveDrawStatePda(nextId, LOTTERY_PROGRAM_ID);

      // Anchor discriminator for "initialize_draw"
      const discriminator = new Uint8Array([
        132, 251, 146, 199, 134, 119, 21, 221,
      ]);
      const drawIdBuf = u64ToLeBytes(nextId);
      const timestampBuf = i64ToLeBytes(BigInt(drawTimestamp));

      const ix = new TransactionInstruction({
        programId: LOTTERY_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: drawPda, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.from([...discriminator, ...drawIdBuf, ...timestampBuf]),
      });

      const tx = new Transaction().add(ix);
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, "confirmed");
      showTxSuccess(sig, `Draw #${nextId} initialized!`);

      await fetchDrawState();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, buying: false }));
    }
  }, [publicKey, connected, connection, sendTransaction, fetchDrawState]);

  return {
    ...state,
    buyTicket,
    buyMultipleTickets,
    triggerDraw,
    claimPrize,
    initializeDraw,
    refetch: fetchDrawState,
    poolVaultBalance: state.poolVaultBalance,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Write a bigint as 8-byte little-endian Uint8Array (browser-safe, no Buffer.writeBigUInt64LE). */
function u64ToLeBytes(value: bigint): Uint8Array {
  const buf = new Uint8Array(8);
  let v = BigInt.asUintN(64, value);
  for (let i = 0; i < 8; i++) {
    buf[i] = Number(v & BigInt(0xff));
    v >>= BigInt(8);
  }
  return buf;
}

/** Write a bigint as signed 8-byte little-endian Uint8Array (browser-safe). */
function i64ToLeBytes(value: bigint): Uint8Array {
  // Two's complement: treat as unsigned for byte layout
  return u64ToLeBytes(BigInt.asUintN(64, value));
}

function generateMockWinningNumbers(): number[] {
  const nums = new Set<number>();
  while (nums.size < 7) {
    nums.add(Math.floor(Math.random() * 49) + 1);
  }
  const arr = Array.from(nums);
  // First 6 sorted as main numbers, 7th is bonus
  const main = arr.slice(0, 6).sort((a, b) => a - b);
  return [...main, arr[6]];
}
