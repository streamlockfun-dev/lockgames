import { NextResponse } from "next/server";
import {
  BACCARAT_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { deriveBaccaratTablePda, parseBaccaratTable, BaccaratTableState } from "@/idl/baccarat";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getConnection } from "@/lib/server-wallet";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

/**
 * POST /api/credits/baccarat/settle
 *
 * Called after on-chain game finishes (undelegated back to base layer).
 * Reads on-chain balances and credits/debits each player's Supabase credits.
 *
 * Body: { wallet: string, tableId: string }
 *
 * Settlement is idempotent.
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

    // Read on-chain table state
    const connection = getConnection();
    const [tablePda] = deriveBaccaratTablePda(tableId, BACCARAT_PROGRAM_ID);
    const accountInfo = await connection.getAccountInfo(tablePda);
    if (!accountInfo) {
      return NextResponse.json({ error: "Table not found on-chain" }, { status: 404 });
    }

    const table = parseBaccaratTable(accountInfo.data as Buffer);

    if (table.state !== BaccaratTableState.Finished) {
      return NextResponse.json({ error: "Game is not finished" }, { status: 400 });
    }

    // Check idempotency
    const { data: existing } = await supabaseAdmin
      .from("baccarat_tables")
      .select("state")
      .eq("table_id", Number(tableId))
      .single();

    if (existing?.state === "settled") {
      return NextResponse.json({ status: "already_settled" });
    }

    // Process each player's balance
    const settlements: { wallet: string; payout: number; balance: number }[] = [];

    for (let i = 0; i < table.players.length; i++) {
      const playerWallet = table.players[i].toBase58();
      const balance = Number(table.balances[i]) / UNIT;

      if (balance === 0) {
        settlements.push({ wallet: playerWallet, payout: 0, balance: 0 });
        continue;
      }

      const txType = balance > 0 ? "game_win" : "game_loss";

      await supabaseAdmin.rpc("adjust_credits", {
        p_wallet: playerWallet,
        p_amount: balance,
        p_type: txType,
        p_reference_id: `baccarat-settle-${tableIdStr}-${playerWallet}`,
      });

      settlements.push({ wallet: playerWallet, payout: balance, balance });
    }

    // Return buy-in to all players
    const buyIn = Number(table.buyInAmount) / UNIT;
    for (let i = 0; i < table.players.length; i++) {
      const playerWallet = table.players[i].toBase58();
      await supabaseAdmin.rpc("adjust_credits", {
        p_wallet: playerWallet,
        p_amount: buyIn,
        p_type: "game_payout",
        p_reference_id: `baccarat-buyin-return-${tableIdStr}-${playerWallet}`,
      });
    }

    // Mark table as settled in Supabase
    await supabaseAdmin
      .from("baccarat_tables")
      .update({ state: "settled" })
      .eq("table_id", Number(tableId));

    return NextResponse.json({
      status: "ok",
      settlements,
      buyInReturned: buyIn,
    });
  } catch (err) {
    console.error("Baccarat settle credit error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
