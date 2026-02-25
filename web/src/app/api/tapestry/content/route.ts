import { NextRequest, NextResponse } from "next/server";
import { tapestry, TAPESTRY_API_KEY } from "@/lib/tapestry";

/**
 * GET /api/tapestry/content?id=<contentId>&requestingProfileId=<optional>
 * Get content details (includes like count, comment count, hasLiked).
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const requestingProfileId =
    req.nextUrl.searchParams.get("requestingProfileId") || undefined;

  try {
    const data = await tapestry.contents.contentsDetail({
      id,
      apiKey: TAPESTRY_API_KEY,
      requestingProfileId,
    });
    return NextResponse.json(data);
  } catch (e: unknown) {
    const message =
      e instanceof Error ? e.message : "Failed to fetch content";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/tapestry/content
 * Find or create a content node (for game pages).
 * Body: { id, profileId?, properties? }
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { id, profileId, properties } = body;

    if (!id) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }

    const result = await tapestry.contents.findOrCreateCreate(
      { apiKey: TAPESTRY_API_KEY },
      {
        id,
        profileId: profileId || undefined,
        properties: properties || undefined,
      }
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const message =
      e instanceof Error ? e.message : "Failed to create content";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
