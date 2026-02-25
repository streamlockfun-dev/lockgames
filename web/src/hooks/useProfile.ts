"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";

export interface TapestryProfile {
  id: string;
  namespace: string;
  created_at: number;
  username: string;
  bio?: string | null;
  image?: string | null;
}

/** Event name dispatched after profile creation so other components can react */
export const PROFILE_CHANGED_EVENT = "tapestry-profile-changed";

export function notifyProfileChanged() {
  window.dispatchEvent(new Event(PROFILE_CHANGED_EVENT));
}

export function useProfile() {
  const { publicKey, connected } = useWallet();
  const [profile, setProfile] = useState<TapestryProfile | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchProfile = useCallback(async () => {
    if (!publicKey || !connected) {
      setProfile(null);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(
        `/api/tapestry/profile?wallet=${publicKey.toBase58()}`
      );
      if (res.ok) {
        const data = await res.json();
        const profiles: TapestryProfile[] = data.profiles ?? [];
        // Use the first profile found for this wallet
        setProfile(profiles.length > 0 ? profiles[0] : null);
      } else {
        setProfile(null);
      }
    } catch {
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [publicKey, connected]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  useEffect(() => {
    const handler = () => fetchProfile();
    window.addEventListener(PROFILE_CHANGED_EVENT, handler);
    return () => window.removeEventListener(PROFILE_CHANGED_EVENT, handler);
  }, [fetchProfile]);

  const createProfile = useCallback(
    async (username: string, bio?: string) => {
      if (!publicKey) throw new Error("Wallet not connected");

      const res = await fetch("/api/tapestry/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          walletAddress: publicKey.toBase58(),
          username,
          bio,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(err.error || "Failed to create profile");
      }

      const result = await res.json();
      if (result.profile) {
        setProfile(result.profile);
      }
      notifyProfileChanged();
      return result;
    },
    [publicKey]
  );

  const updateProfile = useCallback(
    async (updates: { username?: string; bio?: string }) => {
      if (!profile) throw new Error("No profile to update");

      const res = await fetch("/api/tapestry/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: profile.id, ...updates }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(err.error || "Failed to update profile");
      }

      notifyProfileChanged();
      return res.json();
    },
    [profile]
  );

  return { profile, loading, createProfile, updateProfile, refetch: fetchProfile };
}
