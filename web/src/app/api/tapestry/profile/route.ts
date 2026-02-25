import { NextRequest, NextResponse } from "next/server";
import { tapestry, TAPESTRY_API_KEY } from "@/lib/tapestry";

/**
 * GET /api/tapestry/profile?wallet=<address>
 * Fetch profiles for a wallet address.
 */
export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet");
  if (!wallet) {
    return NextResponse.json({ error: "wallet required" }, { status: 400 });
  }

  try {
    const data = await tapestry.profiles.profilesList({
      apiKey: TAPESTRY_API_KEY,
      walletAddress: wallet,
    });
    // SDK returns { profiles: [{ profile: {...}, wallet, ... }] } — unwrap the nested profile objects
    const profiles = (data.profiles ?? []).map((item: Record<string, unknown>) => {
      const inner = item.profile;
      return typeof inner === "object" && inner !== null ? inner : item;
    });
    return NextResponse.json({ profiles });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Failed to fetch profile";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/tapestry/profile
 * Find or create a profile for a wallet address.
 * Body: { walletAddress, username, bio? }
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { walletAddress, username, bio } = body;

    if (!walletAddress || !username) {
      return NextResponse.json(
        { error: "walletAddress and username required" },
        { status: 400 }
      );
    }

    const result = await tapestry.profiles.findOrCreateCreate(
      { apiKey: TAPESTRY_API_KEY },
      {
        walletAddress,
        username,
        bio: bio || undefined,
        blockchain: "SOLANA",
      }
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const message =
      e instanceof Error ? e.message : "Failed to create profile";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * PUT /api/tapestry/profile
 * Update an existing profile.
 * Body: { profileId, username?, bio? }
 */
export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const { profileId, username, bio } = body;

    if (!profileId) {
      return NextResponse.json(
        { error: "profileId required" },
        { status: 400 }
      );
    }

    const result = await tapestry.profiles.profilesUpdate(
      { id: profileId, apiKey: TAPESTRY_API_KEY },
      {
        username: username || undefined,
        bio: bio ?? undefined,
      }
    );

    return NextResponse.json(result);
  } catch (e: unknown) {
    const message =
      e instanceof Error ? e.message : "Failed to update profile";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
