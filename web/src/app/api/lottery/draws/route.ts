import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { LOTTERY_DRAW_INTERVAL_SECONDS } from "@/constants";

/**
 * GET /api/lottery/draws?limit=5
 *
 * Returns recent lottery draws ordered by draw_at descending.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(Number(searchParams.get("limit") ?? 10), 50);

  const { data, error } = await supabaseAdmin
    .from("lottery_draws")
    .select("*")
    .order("id", { ascending: false })
    .limit(limit);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ draws: data });
}

/**
 * POST /api/lottery/draws
 *
 * Initialize a new lottery draw. If no open draw exists, creates one.
 * Body: { drawAt?: string (ISO 8601) }
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));

    // Check if there's already an open draw
    const { data: existing } = await supabaseAdmin
      .from("lottery_draws")
      .select("id")
      .eq("state", "open")
      .limit(1);

    if (existing && existing.length > 0) {
      return NextResponse.json({
        status: "exists",
        drawId: existing[0].id,
        message: "An open draw already exists",
      });
    }

    // Calculate draw time
    const drawAt =
      body.drawAt ||
      new Date(Date.now() + LOTTERY_DRAW_INTERVAL_SECONDS * 1000).toISOString();

    const { data: draw, error } = await supabaseAdmin
      .from("lottery_draws")
      .insert({
        draw_at: drawAt,
        state: "open",
        prize_pool: 0,
        treasury_pool: 0,
        reserve_pool: 0,
      })
      .select("id")
      .single();

    if (error) {
      return NextResponse.json(
        { error: "Failed to create draw", details: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ status: "ok", drawId: draw.id });
  } catch (err) {
    console.error("Create draw error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
