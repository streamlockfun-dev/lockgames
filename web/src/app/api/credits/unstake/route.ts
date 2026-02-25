import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import {
  STAKING_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { parseUserStake } from "@/idl/staking";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getConnection } from "@/lib/server-wallet";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

/**
 * POST /api/credits/unstake
 *
 * After the user sends an on-chain unstake_lock transaction, they call this
 * route to debit the credits that were granted for this stake.
 *
 * Body: { wallet: string, stakePda: string, withdrawTx: string }
 *
 * Flow:
 * 1. Verify the on-chain stake is marked as withdrawn
 * 2. Find the matching Supabase stake record
 * 3. Debit the credits_granted via adjust_credits()
 * 4. Mark the stake as withdrawn in Supabase
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const walletStr = body.wallet as string;
    const stakePdaStr = body.stakePda as string;
    const withdrawTx = body.withdrawTx as string;

    if (!walletStr || !stakePdaStr || !withdrawTx) {
      return NextResponse.json(
        { error: "wallet, stakePda, and withdrawTx are required" },
        { status: 400 }
      );
    }

    let wallet: PublicKey;
    let stakePda: PublicKey;
    try {
      wallet = new PublicKey(walletStr);
      stakePda = new PublicKey(stakePdaStr);
    } catch {
      return NextResponse.json({ error: "Invalid public key" }, { status: 400 });
    }

    // Verify on-chain that the stake is withdrawn
    const connection = getConnection();
    const accountInfo = await connection.getAccountInfo(stakePda);
    if (!accountInfo) {
      return NextResponse.json(
        { error: "Stake account not found on-chain" },
        { status: 404 }
      );
    }
    if (!accountInfo.owner.equals(STAKING_PROGRAM_ID)) {
      return NextResponse.json(
        { error: "Account is not owned by staking program" },
        { status: 400 }
      );
    }

    const stakeData = parseUserStake(accountInfo.data as Buffer);

    if (!stakeData.user.equals(wallet)) {
      return NextResponse.json(
        { error: "Stake does not belong to this wallet" },
        { status: 403 }
      );
    }

    if (!stakeData.withdrawn) {
      return NextResponse.json(
        { error: "Stake has not been withdrawn on-chain" },
        { status: 400 }
      );
    }

    // Find the Supabase stake record by matching lock_amount + locked_until + wallet
    const lockAmountHuman = Number(stakeData.lockAmount) / UNIT;
    const lockedUntilIso = new Date(Number(stakeData.lockedUntil) * 1000).toISOString();

    const { data: stakeRecord, error: findError } = await supabaseAdmin
      .from("stakes")
      .select("id, credits_granted, withdrawn")
      .eq("wallet_address", walletStr)
      .eq("withdrawn", false)
      .eq("lock_amount", lockAmountHuman)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();

    if (findError || !stakeRecord) {
      return NextResponse.json(
        { error: "No matching active stake found in database" },
        { status: 404 }
      );
    }

    if (stakeRecord.withdrawn) {
      return NextResponse.json({
        status: "already_processed",
        message: "This unstake has already been processed",
      });
    }

    // Debit credits
    const { data: newBalance, error: creditError } = await supabaseAdmin.rpc(
      "adjust_credits",
      {
        p_wallet: walletStr,
        p_amount: -stakeRecord.credits_granted,
        p_type: "unstake",
        p_reference_id: withdrawTx,
      }
    );

    if (creditError) {
      console.error("Credit debit error:", creditError);
      return NextResponse.json(
        { error: "Failed to debit credits", details: creditError.message },
        { status: 500 }
      );
    }

    // Mark stake as withdrawn
    await supabaseAdmin
      .from("stakes")
      .update({ withdrawn: true, withdraw_tx: withdrawTx })
      .eq("id", stakeRecord.id);

    return NextResponse.json({
      status: "ok",
      creditsDebited: stakeRecord.credits_granted,
      newBalance,
    });
  } catch (err) {
    console.error("Unstake credit error:", err);
    return NextResponse.json(
      { error: "Failed to process unstake", details: String(err) },
      { status: 500 }
    );
  }
}
