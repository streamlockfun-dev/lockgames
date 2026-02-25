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
 * POST /api/credits/inbetween/create-table
 *
 * Called after on-chain create_table tx succeeds.
 * Verifies the table exists on-chain and debits buy-in credits.
 *
 * Body: { wallet: string, tableId: string, buyInAmount: string }
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const walletStr = body.wallet as string;
    const tableIdStr = body.tableId as string;
    const buyInStr = body.buyInAmount as string;

    if (!walletStr || !tableIdStr) {
      return NextResponse.json({ error: "wallet and tableId required" }, { status: 400 });
    }

    const tableId = BigInt(tableIdStr);
    const buyInAmount = Number(buyInStr) / UNIT;

    // Verify on-chain table exists
    const connection = getConnection();
    const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
    const accountInfo = await connection.getAccountInfo(tablePda);
    if (!accountInfo) {
      return NextResponse.json({ error: "Table not found on-chain" }, { status: 404 });
    }

    const table = parseTable(accountInfo.data as Buffer);

    // Verify the wallet is the host (first player)
    if (table.players[0]?.toBase58() !== walletStr) {
      return NextResponse.json({ error: "Wallet is not the host" }, { status: 403 });
    }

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
        p_reference_id: `inbetween-create-${tableIdStr}`,
      }
    );

    if (creditError) {
      return NextResponse.json(
        { error: "Failed to debit credits", details: creditError.message },
        { status: 500 }
      );
    }

    // Record in Supabase
    await supabaseAdmin.from("inbetween_tables").upsert(
      {
        table_id: Number(tableId),
        host_wallet: walletStr,
        players: [walletStr],
        buy_in: buyInAmount,
        pot: buyInAmount,
        state: "waiting",
      },
      { onConflict: "table_id", ignoreDuplicates: true }
    );

    return NextResponse.json({ status: "ok", newBalance, buyInDebited: buyInAmount });
  } catch (err) {
    console.error("Create table credit error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
