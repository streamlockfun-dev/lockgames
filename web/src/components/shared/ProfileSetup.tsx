"use client";

import { useState } from "react";
import type { TapestryProfile } from "@/hooks/useProfile";

interface ProfileSetupProps {
  onSubmit: (username: string, bio?: string) => Promise<unknown>;
  onClose: () => void;
  /** If provided, pre-fills the form for editing */
  existingProfile?: TapestryProfile | null;
}

export function ProfileSetup({ onSubmit, onClose, existingProfile }: ProfileSetupProps) {
  const isEdit = !!existingProfile;
  const [username, setUsername] = useState(existingProfile?.username ?? "");
  const [bio, setBio] = useState(existingProfile?.bio ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) return;

    if (trimmed.length < 3) {
      setError("Username must be at least 3 characters");
      return;
    }
    if (trimmed.length > 20) {
      setError("Username must be 20 characters or less");
      return;
    }
    if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
      setError("Only letters, numbers, and underscores allowed");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed, bio.trim() || undefined);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Failed to ${isEdit ? "update" : "create"} profile`
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-bg-card p-6 shadow-2xl">
        <h2 className="font-[var(--font-noto-serif-sc)] text-lg font-bold text-text-primary">
          {isEdit ? "Edit Profile" : "Set Up Your Profile"}
        </h2>
        <p className="mt-1 text-sm text-text-muted">
          {isEdit
            ? "Update your username or bio."
            : "Choose a username to appear in games and comments."}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="username"
              className="block text-xs font-medium text-text-muted"
            >
              Username
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. lucky_ace"
              maxLength={20}
              autoFocus
              className="mt-1 w-full rounded-lg border border-border bg-bg-dark px-3 py-2 text-sm text-text-primary placeholder:text-text-muted/50 focus:border-gold-primary focus:outline-none focus:ring-1 focus:ring-gold-primary"
            />
          </div>

          <div>
            <label
              htmlFor="bio"
              className="block text-xs font-medium text-text-muted"
            >
              Bio{" "}
              <span className="text-text-muted/50">(optional)</span>
            </label>
            <input
              id="bio"
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="High roller from Singapore"
              maxLength={100}
              className="mt-1 w-full rounded-lg border border-border bg-bg-dark px-3 py-2 text-sm text-text-primary placeholder:text-text-muted/50 focus:border-gold-primary focus:outline-none focus:ring-1 focus:ring-gold-primary"
            />
          </div>

          {error && <p className="text-xs text-red-light">{error}</p>}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg border border-border px-3 py-2 text-sm text-text-muted transition-colors hover:bg-bg-surface"
            >
              {isEdit ? "Cancel" : "Skip"}
            </button>
            <button
              type="submit"
              disabled={submitting || !username.trim()}
              className="flex-1 rounded-lg bg-gold-primary px-3 py-2 text-sm font-semibold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50"
            >
              {submitting
                ? isEdit
                  ? "Saving..."
                  : "Creating..."
                : isEdit
                  ? "Save"
                  : "Create Profile"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
