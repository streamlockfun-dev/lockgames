"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  LOTTERY_PROGRAM_ID,
  LOTTERY_TICKET_PRICE_LAMPORTS,
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
} from "@/constants";
import {
  DrawState,
  DrawPhase,
  Ticket,
  parseDrawState,
  parseTicket,
  deriveDrawStatePda,
  deriveTicketPda,
  deriveTreasuryPda,
  deriveReservePda,
} from "@/idl/lottery";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";

// ---------------------------------------------------------------------------
// Mock / simulated state for development (before program deployment)
// ---------------------------------------------------------------------------

function createMockDrawState(drawId: number): DrawState {
  const now = Math.floor(Date.now() / 1000);
  // Next draw at the coming 21:30 SGT (UTC+8) → 13:30 UTC
  const today1330Utc = new Date();
  today1330Utc.setUTCHours(13, 30, 0, 0);
  let drawTimestamp = Math.floor(today1330Utc.getTime() / 1000);
  if (drawTimestamp <= now) drawTimestamp += 86400; // tomorrow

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
  drawTimestamp: Math.floor(Date.now() / 1000) - 86400,
  ticketCount: BigInt(124),
  prizePool: BigInt(12.4 * LAMPORTS_PER_SOL),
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
    loading: true,
    buying: false,
    triggering: false,
    claiming: false,
  });

  const subscriptionRef = useRef<number | null>(null);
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
      // Fetch current draw (latest draw ID would be tracked via a global counter)
      // For now, we attempt draw ID 1 and increment
      // In production, there would be a global state PDA tracking the current draw ID
      const [drawPda] = deriveDrawStatePda(BigInt(1), LOTTERY_PROGRAM_ID);
      const accountInfo = await connection.getAccountInfo(drawPda);

      if (accountInfo) {
        const drawState = parseDrawState(accountInfo.data as Buffer);
        setState((s) => ({ ...s, currentDraw: drawState, loading: false }));
      } else {
        setState((s) => ({ ...s, loading: false }));
      }
    } catch (err) {
      console.error("Failed to fetch draw state:", err);
      setState((s) => ({
        ...s,
        currentDraw: createMockDrawState(1042),
        previousDraw: MOCK_PREVIOUS_DRAW,
        loading: false,
      }));
    }
  }, [connection, isProgramDeployed]);

  // -----------------------------------------------------------------------
  // Subscribe to account changes (real-time updates)
  // -----------------------------------------------------------------------
  useEffect(() => {
    fetchDrawState();

    return () => {
      if (subscriptionRef.current !== null) {
        connection.removeAccountChangeListener(subscriptionRef.current);
      }
    };
  }, [fetchDrawState, connection]);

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
                    BigInt(Math.floor(LOTTERY_TICKET_PRICE_LAMPORTS * 0.7)),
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
        const [treasuryPda] = deriveTreasuryPda(LOTTERY_PROGRAM_ID);
        const [reservePda] = deriveReservePda(LOTTERY_PROGRAM_ID);

        // Build buy_ticket instruction
        // Anchor discriminator for "buy_ticket" (first 8 bytes of SHA256("global:buy_ticket"))
        const discriminator = Buffer.from([
          0xc8, 0x4a, 0x54, 0x0e, 0x57, 0x68, 0x4a, 0x2d,
        ]);
        const drawIdBuf = Buffer.alloc(8);
        drawIdBuf.writeBigUInt64LE(drawId);
        const numbersBuf = Buffer.from(sorted);

        const instructionData = Buffer.concat([discriminator, drawIdBuf, numbersBuf]);

        const ix = new TransactionInstruction({
          programId: LOTTERY_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: drawPda, isSigner: false, isWritable: true },
            { pubkey: ticketPda, isSigner: false, isWritable: true },
            { pubkey: treasuryPda, isSigner: false, isWritable: true },
            { pubkey: reservePda, isSigner: false, isWritable: true },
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
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, buying: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, state.currentDraw, isProgramDeployed, fetchDrawState]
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

      const discriminator = Buffer.from([
        0xa0, 0xb1, 0xc2, 0xd3, 0xe4, 0xf5, 0x06, 0x17,
      ]);
      const drawIdBuf = Buffer.alloc(8);
      drawIdBuf.writeBigUInt64LE(drawId);

      const ix = new TransactionInstruction({
        programId: LOTTERY_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: drawPda, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([discriminator, drawIdBuf]),
      });

      const tx = new Transaction().add(ix);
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

        // Build claim_prize instruction (similar pattern)
        const drawId = ticket.drawId;
        const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);

        const discriminator = Buffer.from([
          0xf1, 0xe2, 0xd3, 0xc4, 0xb5, 0xa6, 0x97, 0x88,
        ]);
        const drawIdBuf = Buffer.alloc(8);
        drawIdBuf.writeBigUInt64LE(drawId);

        const ix = new TransactionInstruction({
          programId: LOTTERY_PROGRAM_ID,
          keys: [
            { pubkey: publicKey, isSigner: true, isWritable: true },
            { pubkey: drawPda, isSigner: false, isWritable: true },
          ],
          data: Buffer.concat([discriminator, drawIdBuf]),
        });

        const tx = new Transaction().add(ix);
        const sig = await sendTransaction(tx, connection);
        await connection.confirmTransaction(sig, "confirmed");
        showTxSuccess(sig, "Prize claimed!");
        await fetchDrawState();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, claiming: false }));
      }
    },
    [publicKey, connected, connection, sendTransaction, isProgramDeployed, fetchDrawState]
  );

  return {
    ...state,
    buyTicket,
    triggerDraw,
    claimPrize,
    refetch: fetchDrawState,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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
