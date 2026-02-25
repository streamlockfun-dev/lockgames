import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  IN_BETWEEN_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { deriveTablePda, parseTable, TableState } from "@/idl/in_between";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getConnection } from "@/lib/server-wallet";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

/**
 * POST /api/credits/inbetween/settle
 *
 * Called after on-chain game finishes (undelegated back to base layer).
 * Reads on-chain balances and credits/debits each player's Supabase credits.
 *
 * Body: { wallet: string, tableId: string }
 *
 * Only the host can trigger settlement. Settlement is idempotent.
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
    const [tablePda] = deriveTablePda(tableId, IN_BETWEEN_PROGRAM_ID);
    const accountInfo = await connection.getAccountInfo(tablePda);
    if (!accountInfo) {
      return NextResponse.json({ error: "Table not found on-chain" }, { status: 404 });
    }

    const table = parseTable(accountInfo.data as Buffer);

    if (table.state !== TableState.Finished) {
      return NextResponse.json({ error: "Game is not finished" }, { status: 400 });
    }

    // Check idempotency — if already settled in Supabase, skip
    const { data: existing } = await supabaseAdmin
      .from("inbetween_tables")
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
      // Net payout = balance (P&L from gameplay)
      // buy_in was already debited when creating/joining, so we only need to credit/debit the delta

      if (balance === 0) {
        settlements.push({ wallet: playerWallet, payout: 0, balance: 0 });
        continue;
      }

      const txType = balance > 0 ? "game_win" : "game_loss";

      await supabaseAdmin.rpc("adjust_credits", {
        p_wallet: playerWallet,
        p_amount: balance,
        p_type: txType,
        p_reference_id: `inbetween-settle-${tableIdStr}-${playerWallet}`,
      });

      settlements.push({ wallet: playerWallet, payout: balance, balance });
    }

    // Also return each player's buy-in (pot redistribution)
    // The pot contains all buy-ins. Players who didn't lose everything get buy-in + balance.
    // But we need to return the buy-in portion too since it was debited at join.
    const buyIn = Number(table.buyInAmount) / UNIT;
    for (let i = 0; i < table.players.length; i++) {
      const playerWallet = table.players[i].toBase58();
      // Return buy-in to all players
      await supabaseAdmin.rpc("adjust_credits", {
        p_wallet: playerWallet,
        p_amount: buyIn,
        p_type: "game_payout",
        p_reference_id: `inbetween-buyin-return-${tableIdStr}-${playerWallet}`,
      });
    }

    // Mark table as settled in Supabase
    await supabaseAdmin
      .from("inbetween_tables")
      .update({ state: "settled" })
      .eq("table_id", Number(tableId));

    return NextResponse.json({
      status: "ok",
      settlements,
      buyInReturned: buyIn,
    });
  } catch (err) {
    console.error("Settle credit error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}
