import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-server";
import {
  LOTTERY_NUMBERS_COUNT,
  LOTTERY_MAX_NUMBER,
  LOTTERY_DRAW_INTERVAL_SECONDS,
  LOTTERY_PROGRAM_ID,
  LOTTERY_TICKET_PRICE,
  LOCK_TOKEN_DECIMALS,
} from "@/constants";
import { getConnection, getFaucetPayer } from "@/lib/server-wallet";
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
} from "@solana/web3.js";
import {
  deriveDrawStatePda,
  deriveProgramIdentityPda,
  parseDrawState,
  DrawPhase,
} from "@/idl/lottery";

const CRON_SECRET = process.env.CRON_SECRET;
const IS_DEVNET = (process.env.NEXT_PUBLIC_CLUSTER || "devnet") === "devnet";

// VRF constants (same as in-between / baccarat hooks)
const VRF_PROGRAM_ID = new PublicKey(
  "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz"
);
const DEFAULT_QUEUE = new PublicKey(
  "Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh"
);

// IDL discriminators
const TRIGGER_DRAW_DISCRIMINATOR = Buffer.from([
  121, 238, 5, 71, 167, 160, 211, 124,
]);
const INITIALIZE_DRAW_DISCRIMINATOR = Buffer.from([
  132, 251, 146, 199, 134, 119, 21, 221,
]);

const UNIT = 10 ** LOCK_TOKEN_DECIMALS;
// Ticket price in display units (credits as stored in DB)
const TICKET_PRICE = LOTTERY_TICKET_PRICE / UNIT; // e.g. 10

// Fixed prizes in display units (credits as stored in DB)
const FIXED_PRIZE_GROUP_5 = TICKET_PRICE; // 1x ticket price — 4 main matches
const FIXED_PRIZE_GROUP_6 = TICKET_PRICE / 2; // 0.5x ticket price — 3 main + bonus
const FIXED_PRIZE_GROUP_7 = TICKET_PRICE / 4; // 0.25x ticket price — 3 main

// Pool-based prize shares (basis points)
const GROUP_1_BPS = 3800; // 38%
const GROUP_2_BPS = 800; // 8%
const GROUP_3_BPS = 550; // 5.5%
const GROUP_4_BPS = 300; // 3%
const BPS_DENOM = 10_000;

/**
 * POST /api/lottery/draw
 *
 * Cron endpoint that performs the lottery draw.
 * Attempts to use on-chain VRF via trigger_draw; falls back to crypto.getRandomValues().
 * Also creates the next draw automatically.
 *
 * Authorization: Bearer <CRON_SECRET>
 * Body: { drawId?: number } — if omitted, finds the next eligible draw
 */
export async function POST(request: Request) {
  // Auth — accepts header or query param (redirects can strip headers)
  const authHeader = request.headers.get("authorization");
  const { searchParams } = new URL(request.url);
  const querySecret = searchParams.get("secret");

  if (
    !IS_DEVNET &&
    CRON_SECRET &&
    authHeader !== `Bearer ${CRON_SECRET}` &&
    querySecret !== CRON_SECRET
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));

    // Find eligible draw
    let drawId = body.drawId as number | undefined;

    if (!drawId) {
      const { data: openDraws } = await supabaseAdmin
        .from("lottery_draws")
        .select("id, draw_at")
        .eq("state", "open")
        .lte("draw_at", new Date().toISOString())
        .order("id", { ascending: true })
        .limit(1);

      if (!openDraws?.length) {
        return NextResponse.json({
          status: "no_draw",
          message: "No eligible draw found",
        });
      }
      drawId = openDraws[0].id;
    }

    // Mark as drawing
    const { data: draw, error: drawError } = await supabaseAdmin
      .from("lottery_draws")
      .update({ state: "drawing" })
      .eq("id", drawId)
      .eq("state", "open")
      .select("*")
      .single();

    if (drawError || !draw) {
      return NextResponse.json(
        { error: "Draw not found or already drawn" },
        { status: 404 }
      );
    }

    // --- Generate winning numbers ---
    let winningNumbers: number[];
    let vrfUsed = false;
    let vrfTxSig: string | null = null;

    try {
      const vrfResult = await generateWinningNumbersVRF(BigInt(drawId));
      winningNumbers = vrfResult.numbers;
      vrfTxSig = vrfResult.txSig;
      vrfUsed = true;
    } catch (vrfErr: unknown) {
      const errMsg = vrfErr instanceof Error ? vrfErr.message : String(vrfErr);
      const errLogs = (vrfErr as { logs?: string[] })?.logs;
      console.warn("[VRF] Failed, falling back to RNG:", errMsg);
      if (errLogs) console.warn("[VRF] TX logs:", errLogs.join("\n"));
      winningNumbers = generateWinningNumbersFallback();
    }

    const mainNumbers = winningNumbers.slice(0, LOTTERY_NUMBERS_COUNT);
    const bonusNumber = winningNumbers[LOTTERY_NUMBERS_COUNT];

    // Update draw with winning numbers + VRF tx signature
    await supabaseAdmin
      .from("lottery_draws")
      .update({
        winning_numbers: winningNumbers,
        bonus_number: bonusNumber,
        state: "claiming",
        ...(vrfTxSig ? { vrf_tx_sig: vrfTxSig } : {}),
      })
      .eq("id", drawId);

    // Score all tickets for this draw
    const { data: tickets } = await supabaseAdmin
      .from("lottery_tickets")
      .select("id, numbers")
      .eq("draw_id", drawId);

    let ticketsScored = 0;
    let totalCommitted = 0;
    const prizePool = draw.prize_pool ?? 0;

    if (tickets?.length) {
      // First pass: score every ticket and determine prize group
      const scoredTickets = tickets.map((ticket) => {
        const { matches, bonusMatch } = scoreTicket(
          ticket.numbers,
          mainNumbers,
          bonusNumber
        );
        const group = getPrizeGroup(matches, bonusMatch);
        return { ...ticket, matches, bonusMatch, group };
      });

      // Count winners per group for pool-based splitting
      const winnersPerGroup = new Map<number, number>();
      for (const t of scoredTickets) {
        if (t.group > 0) {
          winnersPerGroup.set(
            t.group,
            (winnersPerGroup.get(t.group) ?? 0) + 1
          );
        }
      }

      // Second pass: calculate prize amounts, update DB, and track total committed
      for (const ticket of scoredTickets) {
        const prize = calculatePrize(
          ticket.group,
          prizePool,
          winnersPerGroup.get(ticket.group) ?? 1
        );
        totalCommitted += prize;

        await supabaseAdmin
          .from("lottery_tickets")
          .update({
            matches: ticket.matches,
            bonus_match: ticket.bonusMatch,
            prize_amount: prize,
          })
          .eq("id", ticket.id);
      }

      ticketsScored = tickets.length;
    }

    // Unawarded pool = original prize pool minus total committed prizes
    const unawarded = Math.max(0, prizePool - totalCommitted);

    // Create next draw (Supabase + on-chain)
    // Next draw gets: reserve + unawarded (jackpot rollover)
    const nextDrawAt = new Date(
      Date.now() + LOTTERY_DRAW_INTERVAL_SECONDS * 1000
    );
    const { data: nextDraw } = await supabaseAdmin
      .from("lottery_draws")
      .insert({
        draw_at: nextDrawAt.toISOString(),
        state: "open",
        prize_pool: (draw.reserve_pool ?? 0) + unawarded,
      })
      .select("id")
      .single();

    // Try to initialize on-chain draw for the next draw
    if (nextDraw?.id) {
      try {
        await initializeOnChainDraw(
          BigInt(nextDraw.id),
          Math.floor(nextDrawAt.getTime() / 1000)
        );
      } catch (err) {
        console.warn("Failed to initialize on-chain draw for next draw:", err);
      }
    }

    return NextResponse.json({
      status: "ok",
      drawId,
      winningNumbers,
      bonusNumber,
      ticketsScored,
      nextDrawId: nextDraw?.id,
      vrfUsed,
      vrfTxSig,
    });
  } catch (err) {
    console.error("Lottery draw error:", err);
    return NextResponse.json(
      { error: "Draw failed", details: String(err) },
      { status: 500 }
    );
  }
}

// ---------------------------------------------------------------------------
// VRF-based winning number generation
// ---------------------------------------------------------------------------

async function generateWinningNumbersVRF(
  drawId: bigint
): Promise<{ numbers: number[]; txSig: string }> {
  const connection = getConnection();
  const payer = getFaucetPayer();

  const [drawStatePda] = deriveDrawStatePda(drawId, LOTTERY_PROGRAM_ID);
  const [programIdentityPda] = deriveProgramIdentityPda(LOTTERY_PROGRAM_ID);

  console.log(
    `[VRF] Attempting VRF for draw ${drawId}, PDA: ${drawStatePda.toBase58()}, program: ${LOTTERY_PROGRAM_ID.toBase58()}`
  );

  // Check if on-chain DrawState exists and is Open
  const drawStateInfo = await connection.getAccountInfo(drawStatePda, {
    commitment: "confirmed",
  });
  if (!drawStateInfo) {
    throw new Error(
      `On-chain DrawState does not exist for draw ${drawId} (PDA: ${drawStatePda.toBase58()})`
    );
  }

  const drawState = parseDrawState(Buffer.from(drawStateInfo.data));
  console.log(`[VRF] On-chain state: phase=${drawState.state}, drawId=${drawState.drawId}`);
  if (drawState.state !== DrawPhase.Open) {
    throw new Error(
      `On-chain DrawState is ${drawState.state}, expected Open`
    );
  }

  // Build trigger_draw instruction
  const drawIdBuf = Buffer.from(new BigUint64Array([drawId]).buffer);
  const ix = new TransactionInstruction({
    programId: LOTTERY_PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: drawStatePda, isSigner: false, isWritable: true },
      { pubkey: DEFAULT_QUEUE, isSigner: false, isWritable: true },
      { pubkey: programIdentityPda, isSigner: false, isWritable: false },
      { pubkey: VRF_PROGRAM_ID, isSigner: false, isWritable: false },
      {
        pubkey: SYSVAR_SLOT_HASHES_PUBKEY,
        isSigner: false,
        isWritable: false,
      },
      {
        pubkey: SystemProgram.programId,
        isSigner: false,
        isWritable: false,
      },
    ],
    data: Buffer.concat([TRIGGER_DRAW_DISCRIMINATOR, drawIdBuf]),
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
  console.log("[VRF] trigger_draw sent:", sig);

  // Don't await confirmTransaction — devnet RPC websockets are unreliable
  // and can hang for 30s+. Instead, poll the account state directly.

  // Poll for VRF callback (up to 60s, every 2s)
  const maxAttempts = 30;
  for (let i = 0; i < maxAttempts; i++) {
    await sleep(2000);

    const info = await connection.getAccountInfo(drawStatePda, {
      commitment: "confirmed",
    });
    if (!info) continue;

    const state = parseDrawState(Buffer.from(info.data));
    console.log(
      `[VRF] Poll ${i + 1}/${maxAttempts}: phase=${state.state}, hasNums=${state.winningNumbers != null}`
    );

    if (state.winningNumbers != null && state.state !== DrawPhase.Open) {
      console.log("[VRF] Callback received! Numbers:", state.winningNumbers);
      return { numbers: state.winningNumbers, txSig: sig };
    }
  }

  throw new Error("VRF callback not received within 60s timeout");
}

// ---------------------------------------------------------------------------
// Fallback: crypto.getRandomValues() (rejection sampling — no modulo bias)
// ---------------------------------------------------------------------------

function generateWinningNumbersFallback(): number[] {
  const nums = new Set<number>();
  while (nums.size < LOTTERY_NUMBERS_COUNT + 1) {
    const buf = new Uint8Array(1);
    crypto.getRandomValues(buf);
    // Rejection sampling to avoid modulo bias: reject values >= 245 (245 = 49 * 5)
    if (buf[0] >= 245) continue;
    const n = (buf[0] % LOTTERY_MAX_NUMBER) + 1;
    nums.add(n);
  }
  const arr = Array.from(nums);
  const main = arr.slice(0, LOTTERY_NUMBERS_COUNT).sort((a, b) => a - b);
  return [...main, arr[LOTTERY_NUMBERS_COUNT]];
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
  // draw_timestamp is i64 — use BigInt64Array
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

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------

function scoreTicket(
  ticketNumbers: number[],
  mainNumbers: number[],
  bonusNumber: number
): { matches: number; bonusMatch: boolean } {
  const mainSet = new Set(mainNumbers);
  const matches = ticketNumbers.filter((n) => mainSet.has(n)).length;
  const bonusMatch = ticketNumbers.includes(bonusNumber);
  return { matches, bonusMatch };
}

/** Determine prize group (1–7, 0 = no prize) — matches on-chain logic */
function getPrizeGroup(matches: number, bonusMatch: boolean): number {
  if (matches === 6) return 1;
  if (matches === 5 && bonusMatch) return 2;
  if (matches === 5) return 3;
  if (matches === 4 && bonusMatch) return 4;
  if (matches === 4) return 5;
  if (matches === 3 && bonusMatch) return 6;
  if (matches === 3) return 7;
  return 0;
}

/**
 * Calculate prize amount in base units.
 * Pool-based groups: split the group's pool share among all winners in that group.
 * Fixed groups: each winner gets the fixed amount.
 */
function calculatePrize(
  group: number,
  prizePool: number,
  winnersInGroup: number
): number {
  if (group <= 0 || winnersInGroup <= 0) return 0;

  switch (group) {
    // Pool-based prizes — split among winners
    case 1:
      return Math.floor(
        (prizePool * GROUP_1_BPS) / BPS_DENOM / winnersInGroup
      );
    case 2:
      return Math.floor(
        (prizePool * GROUP_2_BPS) / BPS_DENOM / winnersInGroup
      );
    case 3:
      return Math.floor(
        (prizePool * GROUP_3_BPS) / BPS_DENOM / winnersInGroup
      );
    case 4:
      return Math.floor(
        (prizePool * GROUP_4_BPS) / BPS_DENOM / winnersInGroup
      );
    // Fixed prizes — each winner gets the full amount
    case 5:
      return FIXED_PRIZE_GROUP_5;
    case 6:
      return FIXED_PRIZE_GROUP_6;
    case 7:
      return FIXED_PRIZE_GROUP_7;
    default:
      return 0;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
