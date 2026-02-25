import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";

/**
 * GET /api/lottery/my-tickets?wallet=<pubkey>&drawId=<optional>
 *
 * Returns all lottery tickets for a given wallet, optionally filtered by draw.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const wallet = searchParams.get("wallet");
  const drawId = searchParams.get("drawId");

  if (!wallet) {
    return NextResponse.json({ error: "wallet query param required" }, { status: 400 });
  }

  let query = supabaseAdmin
    .from("lottery_tickets")
    .select("*")
    .eq("owner_wallet", wallet)
    .order("created_at", { ascending: false });

  if (drawId) {
    query = query.eq("draw_id", Number(drawId));
  }

  const { data, error } = await query.limit(200);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ tickets: data });
}
