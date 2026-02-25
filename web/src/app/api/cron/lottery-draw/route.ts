import { NextResponse } from "next/server";

const CRON_SECRET =
  process.env.CRON_SECRET || process.env.LOTTERY_DRAW_CRON_SECRET;

/**
 * POST /api/cron/lottery-draw
 *
 * Keeper endpoint that triggers the Supabase-backed lottery draw.
 * Configure an external cron (e.g. cron-job.org) to POST every 5 minutes with
 * Authorization: Bearer <CRON_SECRET>.
 */
export async function POST(request: Request) {
  const authHeader = request.headers.get("authorization");
  const { searchParams } = new URL(request.url);
  const querySecret = searchParams.get("secret");

  const isAuthed =
    CRON_SECRET &&
    (authHeader === `Bearer ${CRON_SECRET}` || querySecret === CRON_SECRET);

  if (!isAuthed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // Delegate to the main draw endpoint
    const origin = new URL(request.url).origin;
    const res = await fetch(`${origin}/api/lottery/draw`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${CRON_SECRET}`,
      },
      body: JSON.stringify({}),
    });

    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (err) {
    console.error("Lottery cron error:", err);
    return NextResponse.json(
      { error: "Failed to trigger draw", details: String(err) },
      { status: 500 }
    );
  }
}

/** GET - health check */
export async function GET() {
  return NextResponse.json({
    service: "lottery-draw-cron",
    status: "ok",
    backend: "supabase",
  });
}
