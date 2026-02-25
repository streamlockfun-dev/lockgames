import { NextRequest, NextResponse } from "next/server";
import { tapestry, TAPESTRY_API_KEY } from "@/lib/tapestry";

/**
 * GET /api/tapestry/comments?contentId=<id>&page=1&pageSize=20&requestingProfileId=<optional>
 * List comments for a content node (game page).
 */
export async function GET(req: NextRequest) {
  const contentId = req.nextUrl.searchParams.get("contentId");
  if (!contentId) {
    return NextResponse.json({ error: "contentId required" }, { status: 400 });
  }

  const page = req.nextUrl.searchParams.get("page") || "1";
  const pageSize = req.nextUrl.searchParams.get("pageSize") || "20";
  const requestingProfileId =
    req.nextUrl.searchParams.get("requestingProfileId") || undefined;

  try {
    const data = await tapestry.comments.commentsList({
      apiKey: TAPESTRY_API_KEY,
      contentId,
      page,
      pageSize,
      requestingProfileId,
    });
    return NextResponse.json(data);
  } catch (e: unknown) {
    const message =
      e instanceof Error ? e.message : "Failed to fetch comments";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/tapestry/comments
 * Create a comment on a content node.
 * Body: { contentId, profileId, text }
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { contentId, profileId, text } = body;

    if (!profileId || !text) {
      return NextResponse.json(
        { error: "profileId and text required" },
        { status: 400 }
      );
    }

    const comment = await tapestry.comments.commentsCreate(
      { apiKey: TAPESTRY_API_KEY },
      {
        contentId: contentId || undefined,
        profileId,
        text,
      }
    );

    return NextResponse.json(comment);
  } catch (e: unknown) {
    const message =
      e instanceof Error ? e.message : "Failed to create comment";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
