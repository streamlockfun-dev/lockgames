import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  IN_BETWEEN_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { deriveTablePda, parseTable } from "@/idl/in_between";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getConnection } from "@/lib/server-wallet";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

/**
 * POST /api/credits/inbetween/join-table
 *
 * Called after on-chain join_table tx succeeds.
 * Verifies the player joined on-chain and debits buy-in credits.
 *
 * Body: { wallet: string, tableId: string }
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const walletStr = body.wallet as string;
    const tableIdStr = body.tableId as string;

    if (!walletStr || !tableIdStr) {
      return NextResponse.json({ error: "wallet and tableId required" }, { status: 400 });
    }

    const tableId = BigInt(tableIdStr);

    // Verify on-chain table
    const connection = getConnection();
    const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
    const accountInfo = await connection.getAccountInfo(tablePda);
    if (!accountInfo) {
      return NextResponse.json({ error: "Table not found on-chain" }, { status: 404 });
    }

    const table = parseTable(accountInfo.data as Buffer);

    // Verify player is in the table
    const isPlayer = table.players.some((p) => p.toBase58() === walletStr);
    if (!isPlayer) {
      return NextResponse.json({ error: "Wallet is not in the table" }, { status: 403 });
    }

    const buyInAmount = Number(table.buyInAmount) / UNIT;

    // Upsert user
    await supabaseAdmin
      .from("users")
      .upsert(
        { wallet_address: walletStr, credits: 0 },
        { onConflict: "wallet_address", ignoreDuplicates: true }
      );

    // Debit buy-in credits
    const { data: newBalance, error: creditError } = await supabaseAdmin.rpc(
      "adjust_credits",
      {
        p_wallet: walletStr,
        p_amount: -buyInAmount,
        p_type: "game_buyin",
        p_reference_id: `inbetween-join-${tableIdStr}-${walletStr}`,
      }
    );

    if (creditError) {
      return NextResponse.json(
        { error: "Failed to debit credits", details: creditError.message },
        { status: 500 }
      );
    }

    // Update Supabase table record
    const { data: existing } = await supabaseAdmin
      .from("inbetween_tables")
      .select("players")
      .eq("table_id", Number(tableId))
      .single();

    if (existing) {
      const players = existing.players || [];
      if (!players.includes(walletStr)) {
        players.push(walletStr);
        await supabaseAdmin
          .from("inbetween_tables")
          .update({ players, pot: buyInAmount * players.length })
          .eq("table_id", Number(tableId));
      }
    }

    return NextResponse.json({ status: "ok", newBalance, buyInDebited: buyInAmount });
  } catch (err) {
    console.error("Join table credit error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
