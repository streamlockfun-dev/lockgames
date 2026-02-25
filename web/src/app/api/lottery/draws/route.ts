import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import { LOTTERY_DRAW_INTERVAL_SECONDS, LOTTERY_PROGRAM_ID } from "@/constants";
import { getConnection, getFaucetPayer } from "@/lib/server-wallet";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
} from "@solana/web3.js";
import { deriveDrawStatePda } from "@/idl/lottery";

// IDL discriminator for initialize_draw
const INITIALIZE_DRAW_DISCRIMINATOR = Buffer.from([
  132, 251, 146, 199, 134, 119, 21, 221,
]);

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
 * Also initializes the corresponding on-chain DrawState PDA.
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
      new Date(
        Date.now() + LOTTERY_DRAW_INTERVAL_SECONDS * 1000
      ).toISOString();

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

    // Initialize on-chain draw (best-effort — don't fail the Supabase draw)
    let onChainSig: string | null = null;
    try {
      onChainSig = await initializeOnChainDraw(
        BigInt(draw.id),
        Math.floor(new Date(drawAt).getTime() / 1000)
      );
    } catch (err) {
      console.warn(
        "Failed to initialize on-chain draw (Supabase draw still created):",
        err
      );
    }

    return NextResponse.json({
      status: "ok",
      drawId: draw.id,
      onChainSig,
    });
  } catch (err) {
    console.error("Create draw error:", err);
    return NextResponse.json(
      { error: "Failed", details: String(err) },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// On-chain draw initialization helper
// ---------------------------------------------------------------------------

async function initializeOnChainDraw(
  drawId: bigint,
  drawTimestampUnix: number
): Promise<string> {
  const connection = getConnection();
  const payer = getFaucetPayer();

  const [drawStatePda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);

  const drawIdBuf = Buffer.from(new BigUint64Array([drawId]).buffer);
  const timestampBuf = Buffer.from(
    new BigInt64Array([BigInt(drawTimestampUnix)]).buffer
  );

  const ix = new TransactionInstruction({
    programId: LOTTERY_PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: drawStatePda, isSigner: false, isWritable: true },
      {
        pubkey: SystemProgram.programId,
        isSigner: false,
        isWritable: false,
      },
    ],
    data: Buffer.concat([INITIALIZE_DRAW_DISCRIMINATOR, drawIdBuf, timestampBuf]),
  });

  const tx = new Transaction().add(ix);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (
    await connection.getLatestBlockhash()
  ).blockhash;
  tx.sign(payer);

  const sig = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight: false,
  });
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}
