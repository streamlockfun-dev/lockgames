import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import {
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOTTERY_DRAW_INTERVAL_SECONDS,
} from "@/constants";

const CRON_SECRET = process.env.CRON_SECRET;

/**
 * POST /api/lottery/draw
 *
 * Cron endpoint that performs the lottery draw using crypto.getRandomValues().
 * Also creates the next draw automatically.
 *
 * Authorization: Bearer <CRON_SECRET>
 * Body: { drawId?: number } — if omitted, finds the next eligible draw
 */
export async function POST(request: Request) {
  // Auth — accepts header or query param (redirects can strip headers)
  const authHeader = request.headers.get("authorization");
  const { searchParams } = new URL(request.url);
  const querySecret = searchParams.get("secret");

  if (
    CRON_SECRET &&
    authHeader !== `Bearer ${CRON_SECRET}` &&
    querySecret !== CRON_SECRET
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));

    // Find eligible draw
    let drawId = body.drawId as number | undefined;

    if (!drawId) {
      const { data: openDraws } = await supabaseAdmin
        .from("lottery_draws")
        .select("id, draw_at")
        .eq("state", "open")
        .lte("draw_at", new Date().toISOString())
        .order("id", { ascending: true })
        .limit(1);

      if (!openDraws?.length) {
        return NextResponse.json({ status: "no_draw", message: "No eligible draw found" });
      }
      drawId = openDraws[0].id;
    }

    // Mark as drawing
    const { data: draw, error: drawError } = await supabaseAdmin
      .from("lottery_draws")
      .update({ state: "drawing" })
      .eq("id", drawId)
      .eq("state", "open")
      .select("*")
      .single();

    if (drawError || !draw) {
      return NextResponse.json({ error: "Draw not found or already drawn" }, { status: 404 });
    }

    // Generate winning numbers using crypto.getRandomValues()
    const winningNumbers = generateWinningNumbers();
    const mainNumbers = winningNumbers.slice(0, LOTTERY_NUMBERS_COUNT);
    const bonusNumber = winningNumbers[LOTTERY_NUMBERS_COUNT];

    // Update draw with winning numbers
    await supabaseAdmin
      .from("lottery_draws")
      .update({
        winning_numbers: winningNumbers,
        bonus_number: bonusNumber,
        state: "claiming",
      })
      .eq("id", drawId);

    // Score all tickets for this draw
    const { data: tickets } = await supabaseAdmin
      .from("lottery_tickets")
      .select("id, numbers")
      .eq("draw_id", drawId);

    if (tickets?.length) {
      for (const ticket of tickets) {
        const { matches, bonusMatch } = scoreTicket(
          ticket.numbers,
          mainNumbers,
          bonusNumber
        );
        const prize = calculatePrize(matches, bonusMatch, draw.prize_pool);

        await supabaseAdmin
          .from("lottery_tickets")
          .update({ matches, bonus_match: bonusMatch, prize_amount: prize })
          .eq("id", ticket.id);
      }
    }

    // Create next draw
    const nextDrawAt = new Date(Date.now() + LOTTERY_DRAW_INTERVAL_SECONDS * 1000);
    const { data: nextDraw } = await supabaseAdmin
      .from("lottery_draws")
      .insert({
        draw_at: nextDrawAt.toISOString(),
        state: "open",
        prize_pool: draw.reserve_pool, // Rollover reserve into next draw
      })
      .select("id")
      .single();

    return NextResponse.json({
      status: "ok",
      drawId,
      winningNumbers,
      bonusNumber,
      ticketsScored: tickets?.length ?? 0,
      nextDrawId: nextDraw?.id,
    });
  } catch (err) {
    console.error("Lottery draw error:", err);
    return NextResponse.json(
      { error: "Draw failed", details: String(err) },
      { status: 500 }
    );
  }
}

/** Generate 7 unique random numbers (1–MAX_NUMBER) using crypto.getRandomValues() */
function generateWinningNumbers(): number[] {
  const nums = new Set<number>();
  while (nums.size < LOTTERY_NUMBERS_COUNT + 1) {
    const buf = new Uint8Array(1);
    crypto.getRandomValues(buf);
    const n = (buf[0] % LOTTERY_MAX_NUMBER) + 1;
    nums.add(n);
  }
  const arr = Array.from(nums);
  // First 6 sorted, 7th is bonus
  const main = arr.slice(0, LOTTERY_NUMBERS_COUNT).sort((a, b) => a - b);
  return [...main, arr[LOTTERY_NUMBERS_COUNT]];
}

function scoreTicket(
  ticketNumbers: number[],
  mainNumbers: number[],
  bonusNumber: number
): { matches: number; bonusMatch: boolean } {
  const mainSet = new Set(mainNumbers);
  const matches = ticketNumbers.filter((n) => mainSet.has(n)).length;
  const bonusMatch = ticketNumbers.includes(bonusNumber);
  return { matches, bonusMatch };
}

/** Calculate prize amount based on matches (Singapore TOTO-style payout) */
function calculatePrize(
  matches: number,
  bonusMatch: boolean,
  prizePool: number
): number {
  // Group 1: 6 main — 38% of pool
  if (matches === 6) return prizePool * 0.38;
  // Group 2: 5 main + bonus — 8%
  if (matches === 5 && bonusMatch) return prizePool * 0.08;
  // Group 3: 5 main — 5.5%
  if (matches === 5) return prizePool * 0.055;
  // Group 4: 4 main + bonus — 3%
  if (matches === 4 && bonusMatch) return prizePool * 0.03;
  // Group 5: 4 main — fixed 0.01 credits
  if (matches === 4) return 0.01;
  // Group 6: 3 main + bonus — fixed 0.005
  if (matches === 3 && bonusMatch) return 0.005;
  // Group 7: 3 main — fixed 0.003
  if (matches === 3) return 0.003;
  return 0;
}
