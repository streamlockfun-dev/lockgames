import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  STAKING_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { parseUserStake, calculateCredits, getMultiplier } from "@/idl/staking";
import { supabaseAdmin } from "@/lib/supabase-server";
import { getConnection } from "@/lib/server-wallet";

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

/**
 * POST /api/credits/stake
 *
 * After the user sends an on-chain stake_lock transaction, they call this route
 * to verify the stake and get credits in Supabase.
 *
 * Body: { wallet: string, stakePda: string, depositTx: string }
 *
 * Flow:
 * 1. Verify the stakePda exists on-chain and belongs to the wallet
 * 2. Calculate credits from lock_amount + lock_hours
 * 3. Upsert user in Supabase + grant credits via adjust_credits()
 * 4. Record the stake in the stakes table (idempotent via deposit_tx)
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const walletStr = body.wallet as string;
    const stakePdaStr = body.stakePda as string;
    const depositTx = body.depositTx as string;

    if (!walletStr || !stakePdaStr || !depositTx) {
      return NextResponse.json(
        { error: "wallet, stakePda, and depositTx are required" },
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

    // Check idempotency — skip if this deposit_tx is already recorded
    const { data: existingStake } = await supabaseAdmin
      .from("stakes")
      .select("id")
      .eq("deposit_tx", depositTx)
      .single();

    if (existingStake) {
      return NextResponse.json({
        status: "already_credited",
        message: "This stake has already been credited",
      });
    }

    // Verify on-chain stake account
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

    // Verify the stake belongs to the wallet
    if (!stakeData.user.equals(wallet)) {
      return NextResponse.json(
        { error: "Stake does not belong to this wallet" },
        { status: 403 }
      );
    }

    const lockAmountHuman = Number(stakeData.lockAmount) / UNIT;
    const credits = calculateCredits(stakeData.lockAmount, stakeData.lockDuration);
    const creditsHuman = Number(credits) / UNIT;
    const multiplier = getMultiplier(stakeData.lockDuration);

    // Upsert user
    await supabaseAdmin
      .from("users")
      .upsert(
        { wallet_address: walletStr, credits: 0 },
        { onConflict: "wallet_address", ignoreDuplicates: true }
      );

    // Record stake
    const { error: stakeInsertError } = await supabaseAdmin
      .from("stakes")
      .insert({
        wallet_address: walletStr,
        lock_amount: lockAmountHuman,
        credits_granted: creditsHuman,
        lock_hours: stakeData.lockDuration,
        multiplier,
        deposit_tx: depositTx,
        locked_until: new Date(Number(stakeData.lockedUntil) * 1000).toISOString(),
      });

    if (stakeInsertError) {
      console.error("Stake insert error:", stakeInsertError);
      return NextResponse.json(
        { error: "Failed to record stake", details: stakeInsertError.message },
        { status: 500 }
      );
    }

    // Credit user
    const { data: newBalance, error: creditError } = await supabaseAdmin.rpc(
      "adjust_credits",
      {
        p_wallet: walletStr,
        p_amount: creditsHuman,
        p_type: "stake",
        p_reference_id: depositTx,
      }
    );

    if (creditError) {
      console.error("Credit error:", creditError);
      return NextResponse.json(
        { error: "Failed to credit user", details: creditError.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      status: "ok",
      lockAmount: lockAmountHuman,
      lockHours: stakeData.lockDuration,
      multiplier,
      creditsGranted: creditsHuman,
      newBalance,
    });
  } catch (err) {
    console.error("Stake credit error:", err);
    return NextResponse.json(
      { error: "Failed to process stake", details: String(err) },
      { status: 500 }
    );
  }
}
