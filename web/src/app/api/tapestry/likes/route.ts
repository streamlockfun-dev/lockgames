import { NextRequest, NextResponse } from "next/server";
import { tapestry, TAPESTRY_API_KEY } from "@/lib/tapestry";

/**
 * POST /api/tapestry/likes
 * Like a content node or comment.
 * Body: { nodeId, profileId }
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { nodeId, profileId } = body;

    if (!nodeId || !profileId) {
      return NextResponse.json(
        { error: "nodeId and profileId required" },
        { status: 400 }
      );
    }

    await tapestry.likes.likesCreate(
      { nodeId, apiKey: TAPESTRY_API_KEY },
      { startId: profileId }
    );

    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to like";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/tapestry/likes
 * Unlike a content node or comment.
 * Body: { nodeId, profileId }
 */
export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json();
    const { nodeId, profileId } = body;

    if (!nodeId || !profileId) {
      return NextResponse.json(
        { error: "nodeId and profileId required" },
        { status: 400 }
      );
    }

    await tapestry.likes.likesDelete(
      { nodeId, apiKey: TAPESTRY_API_KEY },
      { startId: profileId }
    );

    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to unlike";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
