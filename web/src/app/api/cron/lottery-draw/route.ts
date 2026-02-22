import { NextResponse } from "next/server";
import {
  Connection,
  Keypair,
  Transaction,
  TransactionInstruction,
  PublicKey,
} from "@solana/web3.js";
import {
  RPC_ENDPOINT,
  LOTTERY_PROGRAM_ID,
} from "@/constants";
import { deriveDrawStatePda, parseDrawState, DrawPhase } from "@/idl/lottery";

const CRON_SECRET = process.env.LOTTERY_DRAW_CRON_SECRET;

/**
 * POST /api/cron/lottery-draw
 *
 * Keeper endpoint that calls `trigger_draw` when the draw timestamp has passed.
 * Protected by LOTTERY_DRAW_CRON_SECRET header. The on-chain instruction is
 * permissionless, so any user can also trigger it from the UI if the cron fails.
 */
export async function POST(request: Request) {
  // Authenticate
  const authHeader = request.headers.get("authorization");
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const isProgramDeployed = !LOTTERY_PROGRAM_ID.equals(PublicKey.default);

  if (!isProgramDeployed) {
    return NextResponse.json({
      status: "skipped",
      message: "Lottery program not yet deployed (using default program ID)",
    });
  }

  try {
    const connection = new Connection(RPC_ENDPOINT, "confirmed");

    // Find the current open draw by scanning recent draw IDs
    // In production, a global counter PDA would track the latest draw ID
    let currentDrawId: bigint | null = null;
    for (let id = 1; id <= 10000; id++) {
      const drawId = BigInt(id);
      const [drawPda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
      const accountInfo = await connection.getAccountInfo(drawPda);

      if (!accountInfo) {
        break; // No more draws
      }

      const drawState = parseDrawState(accountInfo.data as Buffer);
      if (drawState.state === DrawPhase.Open) {
        currentDrawId = drawId;
        break;
      }
    }

    if (currentDrawId === null) {
      return NextResponse.json({
        status: "no_draw",
        message: "No open draw found",
      });
    }

    const [drawPda] = deriveDrawStatePda(currentDrawId, LOTTERY_PROGRAM_ID);
    const drawAccount = await connection.getAccountInfo(drawPda);
    if (!drawAccount) {
      return NextResponse.json(
        { error: "Draw account not found" },
        { status: 404 }
      );
    }

    const drawState = parseDrawState(drawAccount.data as Buffer);
    const now = Math.floor(Date.now() / 1000);

    if (now < drawState.drawTimestamp) {
      return NextResponse.json({
        status: "too_early",
        message: `Draw time not reached. Remaining: ${drawState.drawTimestamp - now}s`,
        drawTimestamp: drawState.drawTimestamp,
      });
    }

    // Build trigger_draw instruction
    // The cron uses a server-side keypair as the fee payer (permissionless instruction)
    const payerSecret = process.env.LOTTERY_CRON_PAYER_SECRET;
    if (!payerSecret) {
      return NextResponse.json(
        { error: "LOTTERY_CRON_PAYER_SECRET not configured" },
        { status: 500 }
      );
    }

    const payer = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(payerSecret))
    );

    const discriminator = Buffer.from([
      0xa0, 0xb1, 0xc2, 0xd3, 0xe4, 0xf5, 0x06, 0x17,
    ]);
    const drawIdBuf = Buffer.alloc(8);
    drawIdBuf.writeBigUInt64LE(currentDrawId);

    const ix = new TransactionInstruction({
      programId: LOTTERY_PROGRAM_ID,
      keys: [
        { pubkey: payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: drawPda, isSigner: false, isWritable: true },
      ],
      data: Buffer.concat([discriminator, drawIdBuf]),
    });

    const tx = new Transaction().add(ix);
    tx.feePayer = payer.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.sign(payer);

    const signature = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(signature, "confirmed");

    return NextResponse.json({
      status: "triggered",
      drawId: currentDrawId.toString(),
      signature,
    });
  } catch (err) {
    console.error("Lottery cron error:", err);
    return NextResponse.json(
      { error: "Failed to trigger draw", details: String(err) },
      { status: 500 }
    );
  }
}

/** GET — health check / status */
export async function GET() {
  return NextResponse.json({
    service: "lottery-draw-cron",
    status: "ok",
    programDeployed: !LOTTERY_PROGRAM_ID.equals(PublicKey.default),
  });
}
