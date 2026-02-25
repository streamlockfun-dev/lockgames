import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";

/**
 * GET /api/credits/balance?wallet=<pubkey>
 *
 * Returns the user's credit balance from Supabase.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const wallet = searchParams.get("wallet");

  if (!wallet) {
    return NextResponse.json({ error: "wallet query param required" }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from("users")
    .select("credits, created_at")
    .eq("wallet_address", wallet)
    .single();

  if (error && error.code === "PGRST116") {
    // User doesn't exist yet — return 0 credits
    return NextResponse.json({ wallet, credits: 0, exists: false });
  }

  if (error) {
    console.error("Credits balance error:", error);
    return NextResponse.json(
      { error: "Failed to fetch balance", details: error.message },
      { status: 500 }
    );
  }

  return NextResponse.json({
    wallet,
    credits: data.credits,
    exists: true,
    createdAt: data.created_at,
  });
}
