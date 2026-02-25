import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";

/**
 * POST /api/lottery/claim-prize
 *
 * Claim a lottery prize. Credits are added to the user's balance.
 * Body: { wallet: string, ticketId: string }
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const wallet = body.wallet as string;
    const ticketId = body.ticketId as string;

    if (!wallet || !ticketId) {
      return NextResponse.json(
        { error: "wallet and ticketId are required" },
        { status: 400 }
      );
    }

    // Fetch ticket
    const { data: ticket, error: ticketError } = await supabaseAdmin
      .from("lottery_tickets")
      .select("*, lottery_draws!inner(state)")
      .eq("id", ticketId)
      .eq("owner_wallet", wallet)
      .single();

    if (ticketError || !ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (ticket.claimed) {
      return NextResponse.json({ status: "already_claimed" });
    }

    if (!ticket.prize_amount || ticket.prize_amount <= 0) {
      return NextResponse.json({ error: "No prize to claim" }, { status: 400 });
    }

    // Verify draw is in claiming state
    const drawState = (ticket as any).lottery_draws?.state;
    if (drawState !== "claiming") {
      return NextResponse.json(
        { error: "Draw is not in claiming phase" },
        { status: 400 }
      );
    }

    // Credit prize
    const { data: newBalance, error: creditError } = await supabaseAdmin.rpc(
      "adjust_credits",
      {
        p_wallet: wallet,
        p_amount: ticket.prize_amount,
        p_type: "lottery_prize",
        p_reference_id: `lottery-prize-${ticketId}`,
      }
    );

    if (creditError) {
      return NextResponse.json(
        { error: "Failed to credit prize", details: creditError.message },
        { status: 500 }
      );
    }

    // Mark ticket as claimed
    await supabaseAdmin
      .from("lottery_tickets")
      .update({ claimed: true })
      .eq("id", ticketId);

    // Decrement prize pool to track claimed payouts
    const { data: drawData } = await supabaseAdmin
      .from("lottery_draws")
      .select("prize_pool")
      .eq("id", ticket.draw_id)
      .single();

    if (drawData) {
      await supabaseAdmin
        .from("lottery_draws")
        .update({
          prize_pool: Math.max(0, (drawData.prize_pool ?? 0) - ticket.prize_amount),
        } as any)
        .eq("id", ticket.draw_id);
    }

    return NextResponse.json({
      status: "ok",
      prizeAmount: ticket.prize_amount,
      newBalance,
    });
  } catch (err) {
    console.error("Claim prize error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
