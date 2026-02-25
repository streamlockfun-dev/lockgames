import { NextRequest, NextResponse } from "next/server";
import { TAPESTRY_API_KEY } from "@/lib/tapestry";

const API = "https://api.usetapestry.dev/api/v1";

/**
 * POST /api/tapestry/likes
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

    const res = await fetch(
      `${API}/likes/${encodeURIComponent(nodeId)}?apiKey=${TAPESTRY_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startId: profileId }),
      }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return NextResponse.json({ error: data.error || "Tapestry error" }, { status: res.status });
    }
    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to like";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/tapestry/likes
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

    const res = await fetch(
      `${API}/likes/${encodeURIComponent(nodeId)}?apiKey=${TAPESTRY_API_KEY}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startId: profileId }),
      }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return NextResponse.json({ error: data.error || "Tapestry error" }, { status: res.status });
    }
    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to unlike";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
