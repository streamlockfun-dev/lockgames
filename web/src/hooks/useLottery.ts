"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  LOTTERY_TICKET_PRICE,
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOTTERY_DRAW_INTERVAL_SECONDS,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { showTxSuccess, showTxError } from "@/components/shared/TransactionToast";
import { notifyCreditsChanged } from "@/hooks/useCredits";

const CREDIT_UNIT = 10 ** LOCK_TOKEN_DECIMALS;

// ---------------------------------------------------------------------------
// Types (Supabase-backed, replaces on-chain DrawState/Ticket)
// ---------------------------------------------------------------------------

export enum DrawPhase {
  Open = "open",
  Drawing = "drawing",
  Claiming = "claiming",
  Closed = "closed",
}

export interface DrawState {
  drawId: bigint;
  drawTimestamp: number; // unix seconds
  ticketCount: bigint;
  prizePool: bigint;
  winningNumbers: number[] | null;
  state: DrawPhase;
  vrfTxSig: string | null; // Solana tx sig for VRF trigger_draw (null = fallback RNG)
  bump: number; // kept for compat with UI components
}

export interface Ticket {
  id: string;
  drawId: bigint;
  owner: string;
  numbers: number[];
  claimed: boolean;
  prizeAmount: number;
  matches: number;
  bonusMatch: boolean;
}

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function createMockDrawState(drawId: number): DrawState {
  const now = Math.floor(Date.now() / 1000);
  const drawTimestamp =
    now - (now % LOTTERY_DRAW_INTERVAL_SECONDS) + LOTTERY_DRAW_INTERVAL_SECONDS;
  return {
    drawId: BigInt(drawId),
    drawTimestamp,
    ticketCount: BigInt(0),
    prizePool: BigInt(0),
    winningNumbers: null,
    state: DrawPhase.Open,
    vrfTxSig: null,
    bump: 0,
  };
}

const MOCK_PREVIOUS_DRAW: DrawState = {
  drawId: BigInt(1041),
  drawTimestamp: Math.floor(Date.now() / 1000) - LOTTERY_DRAW_INTERVAL_SECONDS,
  ticketCount: BigInt(124),
  prizePool: BigInt(12.4 * CREDIT_UNIT),
  winningNumbers: [3, 11, 22, 35, 41, 47, 18],
  state: DrawPhase.Claiming,
  vrfTxSig: null,
  bump: 0,
};

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface LotteryState {
  currentDraw: DrawState | null;
  previousDraw: DrawState | null;
  previousDraws: DrawState[];
  myTickets: Ticket[];
  poolVaultBalance: bigint;
  loading: boolean;
  buying: boolean;
  triggering: boolean;
  claiming: boolean;
}

export function useLottery() {
  const { publicKey, connected } = useWallet();

  const [state, setState] = useState<LotteryState>({
    currentDraw: null,
    previousDraw: null,
    previousDraws: [],
    myTickets: [],
    poolVaultBalance: BigInt(0),
    loading: true,
    buying: false,
    triggering: false,
    claiming: false,
  });

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // -----------------------------------------------------------------------
  // Fetch draws from API
  // -----------------------------------------------------------------------
  const fetchDrawState = useCallback(async () => {
    try {
      const res = await fetch("/api/lottery/draws?limit=7");
      if (!res.ok) {
        // API not yet configured — use mock
        setState((s) => ({
          ...s,
          currentDraw: createMockDrawState(1),
          previousDraw: MOCK_PREVIOUS_DRAW,
          previousDraws: [MOCK_PREVIOUS_DRAW],
          loading: false,
        }));
        return;
      }

      const { draws } = await res.json();

      let currentDraw: DrawState | null = null;
      const pastDraws: DrawState[] = [];

      for (const d of draws) {
        const ds = mapDrawToState(d);
        if (
          (ds.state === DrawPhase.Open || ds.state === DrawPhase.Drawing) &&
          !currentDraw
        ) {
          currentDraw = ds;
        } else if (
          ds.state === DrawPhase.Claiming ||
          ds.state === DrawPhase.Closed ||
          ds.state === DrawPhase.Drawing
        ) {
          pastDraws.push(ds);
        }
      }

      // If no open/drawing draw found, promote first claiming draw to currentDraw
      // so the UI doesn't show "No active draw / initialize first draw"
      if (!currentDraw && pastDraws.length > 0 && pastDraws[0].state === DrawPhase.Claiming) {
        currentDraw = pastDraws.shift()!;
      }

      const cappedDraws = pastDraws.slice(0, 5);
      const previousDraw = cappedDraws[0] ?? null;

      setState((s) => ({
        ...s,
        currentDraw,
        previousDraw,
        previousDraws: cappedDraws,
        poolVaultBalance: currentDraw?.prizePool ?? BigInt(0),
        loading: false,
      }));
    } catch {
      // Fallback to mock
      setState((s) => ({
        ...s,
        currentDraw: createMockDrawState(1),
        previousDraw: MOCK_PREVIOUS_DRAW,
        previousDraws: [MOCK_PREVIOUS_DRAW],
        loading: false,
      }));
    }
  }, []);

  // -----------------------------------------------------------------------
  // Fetch user's tickets from API
  // -----------------------------------------------------------------------
  const fetchMyTickets = useCallback(async () => {
    if (!publicKey) {
      setState((s) => ({ ...s, myTickets: [] }));
      return;
    }

    try {
      const res = await fetch(
        `/api/lottery/my-tickets?wallet=${publicKey.toBase58()}`
      );
      if (!res.ok) return;

      const { tickets } = await res.json();
      const mapped: Ticket[] = (tickets ?? []).map((t: any) => ({
        id: t.id,
        drawId: BigInt(t.draw_id),
        owner: t.owner_wallet,
        numbers: t.numbers,
        claimed: t.claimed,
        prizeAmount: t.prize_amount ?? 0,
        matches: t.matches ?? 0,
        bonusMatch: t.bonus_match ?? false,
      }));

      setState((s) => ({ ...s, myTickets: mapped }));
    } catch {
      // silently fail
    }
  }, [publicKey]);

  // -----------------------------------------------------------------------
  // Initial fetch & polling
  // -----------------------------------------------------------------------
  useEffect(() => {
    fetchDrawState();
    fetchMyTickets();
  }, [fetchDrawState, fetchMyTickets]);

  // Poll every 5s when a draw is in progress or claiming
  useEffect(() => {
    const currentState = state.currentDraw?.state;
    const prevState = state.previousDraw?.state;
    const shouldPoll =
      currentState === DrawPhase.Open ||
      currentState === DrawPhase.Drawing ||
      currentState === DrawPhase.Claiming ||
      prevState === DrawPhase.Drawing;

    if (shouldPoll) {
      pollRef.current = setInterval(() => {
        fetchDrawState();
        fetchMyTickets();
      }, 5000);
    }

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [
    state.previousDraw?.state,
    state.currentDraw?.state,
    fetchDrawState,
    fetchMyTickets,
  ]);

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

      setState((s) => ({ ...s, buying: true }));

      try {
        const drawId = state.currentDraw
          ? Number(state.currentDraw.drawId)
          : 1;

        const res = await fetch("/api/lottery/buy-ticket", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            wallet: publicKey.toBase58(),
            drawId,
            tickets: [numbers],
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          showTxError(new Error(data.error || "Failed to buy ticket"));
          return;
        }

        showTxSuccess("ticket-" + Date.now(), "Ticket purchased!");
        notifyCreditsChanged();
        await fetchDrawState();
        await fetchMyTickets();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, buying: false }));
      }
    },
    [publicKey, connected, state.currentDraw, fetchDrawState, fetchMyTickets]
  );

  // -----------------------------------------------------------------------
  // Buy multiple tickets
  // -----------------------------------------------------------------------
  const buyMultipleTickets = useCallback(
    async (ticketNumbers: number[][]) => {
      if (!publicKey || !connected) {
        showTxError(new Error("Wallet not connected"));
        return;
      }

      setState((s) => ({ ...s, buying: true }));

      try {
        const drawId = state.currentDraw
          ? Number(state.currentDraw.drawId)
          : 1;

        const res = await fetch("/api/lottery/buy-ticket", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            wallet: publicKey.toBase58(),
            drawId,
            tickets: ticketNumbers,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          showTxError(new Error(data.error || "Failed to buy tickets"));
          return;
        }

        showTxSuccess(
          "multi-ticket-" + Date.now(),
          `${ticketNumbers.length} tickets purchased!`
        );
        notifyCreditsChanged();
        await fetchDrawState();
        await fetchMyTickets();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, buying: false }));
      }
    },
    [publicKey, connected, state.currentDraw, fetchDrawState, fetchMyTickets]
  );

  // -----------------------------------------------------------------------
  // Trigger draw (anyone can trigger when time has passed)
  // -----------------------------------------------------------------------
  const triggerDraw = useCallback(async () => {
    if (!publicKey || !connected) {
      showTxError(new Error("Wallet not connected"));
      return;
    }

    setState((s) => ({ ...s, triggering: true }));

    try {
      const drawId = state.currentDraw
        ? Number(state.currentDraw.drawId)
        : undefined;

      const res = await fetch("/api/lottery/draw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ drawId }),
      });

      const data = await res.json();
      if (!res.ok) {
        showTxError(new Error(data.error || "Failed to trigger draw"));
        return;
      }

      showTxSuccess("draw-" + Date.now(), "Draw triggered!");
      await fetchDrawState();
      await fetchMyTickets();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, triggering: false }));
    }
  }, [publicKey, connected, state.currentDraw, fetchDrawState, fetchMyTickets]);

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
        const res = await fetch("/api/lottery/claim-prize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            wallet: publicKey.toBase58(),
            ticketId: ticket.id,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          showTxError(new Error(data.error || "Failed to claim prize"));
          return;
        }

        showTxSuccess("claim-" + Date.now(), "Prize claimed!");
        notifyCreditsChanged();
        await fetchMyTickets();
      } catch (err) {
        showTxError(err);
      } finally {
        setState((s) => ({ ...s, claiming: false }));
      }
    },
    [publicKey, connected, fetchMyTickets]
  );

  // -----------------------------------------------------------------------
  // Initialize first draw (creates a Supabase draw record)
  // -----------------------------------------------------------------------
  const initializeDraw = useCallback(async () => {
    if (!publicKey || !connected) {
      showTxError(new Error("Wallet not connected"));
      return;
    }

    setState((s) => ({ ...s, buying: true }));

    try {
      const now = Math.floor(Date.now() / 1000);
      const drawAt =
        now -
        (now % LOTTERY_DRAW_INTERVAL_SECONDS) +
        LOTTERY_DRAW_INTERVAL_SECONDS;

      // Create draw directly via Supabase-backed API
      // For now, use a simple fetch to the draws endpoint
      // In production this would be an admin-only endpoint
      const res = await fetch("/api/lottery/draws", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          drawAt: new Date(drawAt * 1000).toISOString(),
        }),
      });

      if (res.ok) {
        showTxSuccess("init-draw-" + Date.now(), "Draw initialized!");
      }
      await fetchDrawState();
    } catch (err) {
      showTxError(err);
    } finally {
      setState((s) => ({ ...s, buying: false }));
    }
  }, [publicKey, connected, fetchDrawState]);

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

function mapDrawToState(d: any): DrawState {
  return {
    drawId: BigInt(d.id),
    drawTimestamp: Math.floor(new Date(d.draw_at).getTime() / 1000),
    ticketCount: BigInt(0), // not tracked per-draw in this model
    prizePool: BigInt(Math.floor((d.prize_pool ?? 0) * CREDIT_UNIT)),
    winningNumbers: d.winning_numbers,
    state: d.state as DrawPhase,
    vrfTxSig: d.vrf_tx_sig ?? null,
    bump: 0,
  };
}
