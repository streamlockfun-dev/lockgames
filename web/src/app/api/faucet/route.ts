import { NextResponse } from "next/server";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
} from "@solana/spl-token";
import {
  STAKING_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { deriveConfigPda, deriveLockMintPda } from "@/idl/staking";
import { getConnection, getFaucetPayer } from "@/lib/server-wallet";

const MAX_FAUCET_LOCK = 1_000; // 1000 $LOCK max per call
const UNIT = 10 ** LOCK_TOKEN_DECIMALS;

// Rate limit: per-wallet cooldown and per-IP hourly cap (devnet $LOCK minting)
const FAUCET_WALLET_COOLDOWN_MS =
  Number(process.env.FAUCET_WALLET_COOLDOWN_MS) || 5 * 60 * 1000; // 5 min default
const FAUCET_IP_MAX_PER_HOUR =
  Number(process.env.FAUCET_IP_MAX_PER_HOUR) || 20;

const lastMintByWallet = new Map<string, number>();
const ipUsage = new Map<string, { count: number; resetAt: number }>();

function getClientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  const xri = request.headers.get("x-real-ip");
  return (xff?.split(",")[0]?.trim() || xri || "unknown").toLowerCase();
}

/** Enforce rate limits; returns error response or null if allowed. */
function checkRateLimit(request: Request, walletStr: string): NextResponse | null {
  const ip = getClientIp(request);
  const now = Date.now();

  // Per-wallet cooldown
  const lastWallet = lastMintByWallet.get(walletStr);
  if (lastWallet != null && now - lastWallet < FAUCET_WALLET_COOLDOWN_MS) {
    const waitSec = Math.ceil(
      (FAUCET_WALLET_COOLDOWN_MS - (now - lastWallet)) / 1000
    );
    return NextResponse.json(
      {
        error: "Rate limited. One mint per wallet per cooldown period.",
        retryAfterSeconds: waitSec,
      },
      { status: 429, headers: { "Retry-After": String(waitSec) } }
    );
  }

  // Per-IP hourly cap
  let entry = ipUsage.get(ip);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + 60 * 60 * 1000 };
    ipUsage.set(ip, entry);
  }
  if (entry.count >= FAUCET_IP_MAX_PER_HOUR) {
    return NextResponse.json(
      {
        error: "Hourly mint limit reached for this network. Try again later.",
      },
      { status: 429 }
    );
  }
  entry.count += 1;

  return null;
}

/** Record successful mint for rate limiting. */
function recordMint(walletStr: string): void {
  lastMintByWallet.set(walletStr, Date.now());
}

// faucet_mint discriminator from IDL
const DISC_FAUCET_MINT = Buffer.from([47, 229, 221, 88, 0, 56, 156, 38]);

/**
 * POST /api/faucet
 *
 * Mints $LOCK tokens to the given wallet (devnet only).
 * Body: { wallet: string, amount?: number }
 * amount is in human-readable units (e.g. 100 = 100 $LOCK). Default 100.
 *
 * The server keypair pays tx fees so users don't need SOL.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const walletStr = body.wallet as string;
    const amountHuman = Math.min(Number(body.amount ?? 100), MAX_FAUCET_LOCK);

    if (!walletStr) {
      return NextResponse.json({ error: "wallet is required" }, { status: 400 });
    }
    if (amountHuman <= 0) {
      return NextResponse.json({ error: "amount must be positive" }, { status: 400 });
    }

    const rateLimitError = checkRateLimit(request, walletStr);
    if (rateLimitError) return rateLimitError;

    let recipient: PublicKey;
    try {
      recipient = new PublicKey(walletStr);
    } catch {
      return NextResponse.json({ error: "Invalid wallet address" }, { status: 400 });
    }

    if (STAKING_PROGRAM_ID.equals(PublicKey.default)) {
      return NextResponse.json({
        status: "mock",
        message: `Would mint ${amountHuman} $LOCK to ${walletStr}`,
      });
    }

    const connection = getConnection();
    const payer = getFaucetPayer();

    const [configPda] = deriveConfigPda(STAKING_PROGRAM_ID);
    const [lockMintPda] = deriveLockMintPda(STAKING_PROGRAM_ID);

    const recipientAta = getAssociatedTokenAddressSync(
      lockMintPda,
      recipient,
      false,
      TOKEN_2022_PROGRAM_ID
    );

    const ixs: TransactionInstruction[] = [];

    // Create ATA if needed
    const ataInfo = await connection.getAccountInfo(recipientAta);
    if (!ataInfo) {
      ixs.push(
        createAssociatedTokenAccountInstruction(
          payer.publicKey,
          recipientAta,
          recipient,
          lockMintPda,
          TOKEN_2022_PROGRAM_ID
        )
      );
    }

    // faucet_mint instruction
    const amountBaseUnits = BigInt(Math.floor(amountHuman * UNIT));
    const amountBuf = Buffer.alloc(8);
    amountBuf.writeBigUInt64LE(amountBaseUnits);

    ixs.push(
      new TransactionInstruction({
        programId: STAKING_PROGRAM_ID,
        keys: [
          { pubkey: payer.publicKey, isSigner: true, isWritable: true },
          { pubkey: configPda, isSigner: false, isWritable: false },
          { pubkey: lockMintPda, isSigner: false, isWritable: true },
          { pubkey: recipientAta, isSigner: false, isWritable: true },
          { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([DISC_FAUCET_MINT, amountBuf]),
      })
    );

    const tx = new Transaction().add(...ixs);
    tx.feePayer = payer.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.sign(payer);

    const signature = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(signature, "confirmed");

    recordMint(walletStr);
    return NextResponse.json({
      status: "ok",
      amount: amountHuman,
      signature,
      wallet: walletStr,
    });
  } catch (err) {
    console.error("Faucet error:", err);
    return NextResponse.json(
      { error: "Faucet failed", details: String(err) },
      { status: 500 }
    );
  }
}
