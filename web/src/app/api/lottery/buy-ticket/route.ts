import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import {
  LOTTERY_TICKET_PRICE,
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;
const TICKET_PRICE_CREDITS = LOTTERY_TICKET_PRICE / UNIT;

// Revenue split
const PRIZE_RATIO = 0.7;
const TREASURY_RATIO = 0.2;
const RESERVE_RATIO = 0.1;

/**
 * POST /api/lottery/buy-ticket
 *
 * Buy one or more lottery tickets using credits.
 * Body: { wallet: string, drawId: number, tickets: number[][] }
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const wallet = body.wallet as string;
    const drawId = body.drawId as number;
    const tickets = body.tickets as number[][];

    if (!wallet || !drawId || !tickets?.length) {
      return NextResponse.json(
        { error: "wallet, drawId, and tickets are required" },
        { status: 400 }
      );
    }

    // Validate all tickets
    for (let i = 0; i < tickets.length; i++) {
      const nums = tickets[i];
      if (nums.length !== LOTTERY_NUMBERS_COUNT) {
        return NextResponse.json(
          { error: `Ticket ${i + 1}: must have exactly ${LOTTERY_NUMBERS_COUNT} numbers` },
          { status: 400 }
        );
      }
      const unique = new Set(nums);
      if (unique.size !== LOTTERY_NUMBERS_COUNT) {
        return NextResponse.json(
          { error: `Ticket ${i + 1}: numbers must be unique` },
          { status: 400 }
        );
      }
      if (nums.some((n) => n < 1 || n > LOTTERY_MAX_NUMBER)) {
        return NextResponse.json(
          { error: `Ticket ${i + 1}: numbers must be 1-${LOTTERY_MAX_NUMBER}` },
          { status: 400 }
        );
      }
    }

    // Verify draw is open
    const { data: draw, error: drawError } = await supabaseAdmin
      .from("lottery_draws")
      .select("id, state, draw_at")
      .eq("id", drawId)
      .single();

    if (drawError || !draw) {
      return NextResponse.json({ error: "Draw not found" }, { status: 404 });
    }

    if (draw.state !== "open") {
      return NextResponse.json({ error: "Draw is not open" }, { status: 400 });
    }

    const now = new Date();
    if (now >= new Date(draw.draw_at)) {
      return NextResponse.json({ error: "Draw time has passed" }, { status: 400 });
    }

    // Debit total credits
    const totalCost = TICKET_PRICE_CREDITS * tickets.length;

    // Upsert user
    await supabaseAdmin
      .from("users")
      .upsert(
        { wallet_address: wallet, credits: 0 },
        { onConflict: "wallet_address", ignoreDuplicates: true }
      );

    const { data: newBalance, error: creditError } = await supabaseAdmin.rpc(
      "adjust_credits",
      {
        p_wallet: wallet,
        p_amount: -totalCost,
        p_type: "lottery_ticket",
        p_reference_id: `lottery-${drawId}-${Date.now()}`,
      }
    );

    if (creditError) {
      return NextResponse.json(
        { error: "Insufficient credits", details: creditError.message },
        { status: 400 }
      );
    }

    // Insert tickets
    const ticketRows = tickets.map((nums) => ({
      draw_id: drawId,
      owner_wallet: wallet,
      numbers: [...nums].sort((a, b) => a - b),
    }));

    const { error: insertError } = await supabaseAdmin
      .from("lottery_tickets")
      .insert(ticketRows);

    if (insertError) {
      // Refund credits if insert fails
      await supabaseAdmin.rpc("adjust_credits", {
        p_wallet: wallet,
        p_amount: totalCost,
        p_type: "lottery_ticket",
        p_reference_id: `lottery-refund-${drawId}-${Date.now()}`,
      });
      return NextResponse.json(
        { error: "Failed to create tickets", details: insertError.message },
        { status: 500 }
      );
    }

    // Update prize pools on the draw
    const prizeAdd = totalCost * PRIZE_RATIO;
    const treasuryAdd = totalCost * TREASURY_RATIO;
    const reserveAdd = totalCost * RESERVE_RATIO;

    // Direct update of prize pools on the draw record
    await supabaseAdmin
      .from("lottery_draws")
      .update({
        prize_pool: (draw as any).prize_pool + prizeAdd,
        treasury_pool: (draw as any).treasury_pool + treasuryAdd,
        reserve_pool: (draw as any).reserve_pool + reserveAdd,
      } as any)
      .eq("id", drawId);

    return NextResponse.json({
      status: "ok",
      ticketCount: tickets.length,
      totalCost,
      newBalance,
    });
  } catch (err) {
    console.error("Buy ticket error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
