import { NextRequest, NextResponse } from "next/server";
import { TAPESTRY_API_KEY } from "@/lib/tapestry";

const API = "https://api.usetapestry.dev/api/v1";

/* ── Rate limit: 3 comments per profile per hour ── */
const MAX_COMMENTS_PER_HOUR = 3;
const WINDOW_MS = 60 * 60 * 1000; // 1 hour

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

/**
 * GET /api/tapestry/comments?contentId=<id>&page=1&pageSize=20&requestingProfileId=<optional>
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
    const params = new URLSearchParams({
      apiKey: TAPESTRY_API_KEY,
      contentId,
      page,
      pageSize,
    });
    if (requestingProfileId) params.set("requestingProfileId", requestingProfileId);

    const res = await fetch(`${API}/comments?${params}`);
    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json({ error: data.error || "Tapestry error" }, { status: res.status });
    }
    return NextResponse.json(data);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to fetch comments";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/tapestry/comments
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

    // Rate limit check
    const now = Date.now();
    const entry = rateLimitMap.get(profileId);
    if (entry && now < entry.resetAt) {
      if (entry.count >= MAX_COMMENTS_PER_HOUR) {
        const retryAfterSeconds = Math.ceil((entry.resetAt - now) / 1000);
        return NextResponse.json(
          { error: "Rate limit exceeded", retryAfterSeconds },
          { status: 429 }
        );
      }
    }

    const res = await fetch(`${API}/comments?apiKey=${TAPESTRY_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contentId: contentId || undefined,
        profileId,
        text,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json({ error: data.error || "Tapestry error" }, { status: res.status });
    }

    // Increment rate limit counter on success
    const current = rateLimitMap.get(profileId);
    if (current && now < current.resetAt) {
      current.count += 1;
    } else {
      rateLimitMap.set(profileId, { count: 1, resetAt: now + WINDOW_MS });
    }

    return NextResponse.json(data);
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to create comment";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
