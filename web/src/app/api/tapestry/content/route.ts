import { NextRequest, NextResponse } from "next/server";
import { TAPESTRY_API_KEY } from "@/lib/tapestry";

const API = "https://api.usetapestry.dev/api/v1";

/* ── In-memory cache of content IDs already created ── */
const createdContentIds = new Set<string>();

/**
 * GET /api/tapestry/content?id=<contentId>&requestingProfileId=<optional>
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const requestingProfileId =
    req.nextUrl.searchParams.get("requestingProfileId") || undefined;

  try {
    const params = new URLSearchParams({ apiKey: TAPESTRY_API_KEY });
    if (requestingProfileId) params.set("requestingProfileId", requestingProfileId);

    const res = await fetch(`${API}/contents/${encodeURIComponent(id)}?${params}`);
    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json({ error: data.error || "Tapestry error" }, { status: res.status });
    }
    return NextResponse.json(data);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to fetch content";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/tapestry/content
 * Body: { id, profileId?, properties? }
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { id, profileId, properties } = body;

    if (!id) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }

    // Return cached response if we already created this content node
    if (createdContentIds.has(id)) {
      return NextResponse.json({ id, cached: true });
    }

    const res = await fetch(`${API}/contents/findOrCreate?apiKey=${TAPESTRY_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        profileId: profileId || undefined,
        properties: properties || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json({ error: data.error || "Tapestry error" }, { status: res.status });
    }

    createdContentIds.add(id);
    return NextResponse.json(data);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to create content";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
