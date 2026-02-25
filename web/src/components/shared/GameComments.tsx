"use client";

import { useCallback, useEffect, useState } from "react";
import { useProfile, type TapestryProfile } from "@/hooks/useProfile";

interface Comment {
  comment: { id: string; created_at: number; text: string };
  author?: {
    id: string;
    username: string;
    image?: string | null;
  };
  socialCounts: { likeCount: number };
  requestingProfileSocialInfo?: { hasLiked: boolean };
}

interface ContentInfo {
  socialCounts: { likeCount: number; commentCount: number };
  requestingProfileSocialInfo?: { hasLiked?: boolean };
}

interface GameCommentsProps {
  /** Unique content ID for this game page, e.g. "game:in-between" */
  contentId: string;
}

export function GameComments({ contentId }: GameCommentsProps) {
  const { profile } = useProfile();
  const [comments, setComments] = useState<Comment[]>([]);
  const [contentInfo, setContentInfo] = useState<ContentInfo | null>(null);
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [rateLimitMsg, setRateLimitMsg] = useState("");

  const fetchComments = useCallback(async () => {
    try {
      const params = new URLSearchParams({ contentId, pageSize: "50" });
      if (profile?.id) params.set("requestingProfileId", profile.id);
      const res = await fetch(`/api/tapestry/comments?${params}`);
      if (res.ok) {
        const data = await res.json();
        setComments(data.comments ?? []);
      }
    } catch {
      // silent fail
    } finally {
      setLoading(false);
    }
  }, [contentId, profile?.id]);

  const fetchContentInfo = useCallback(async () => {
    try {
      const params = new URLSearchParams({ id: contentId });
      if (profile?.id) params.set("requestingProfileId", profile.id);
      const res = await fetch(`/api/tapestry/content?${params}`);
      if (res.ok) {
        const data = await res.json();
        setContentInfo(data);
      }
    } catch {
      // silent fail
    }
  }, [contentId, profile?.id]);

  // Ensure content node exists (requires a profile), then fetch
  useEffect(() => {
    async function init() {
      // Create content node if it doesn't exist — needs profileId
      if (profile?.id) {
        try {
          await fetch("/api/tapestry/content", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: contentId,
              profileId: profile.id,
              properties: [
                { key: "type", value: "game_page" },
              ],
            }),
          });
        } catch {
          // ignore — may already exist
        }
      }
      fetchComments();
      fetchContentInfo();
    }
    init();
  }, [contentId, profile?.id, fetchComments, fetchContentInfo]);

  async function handlePost() {
    if (!profile || !text.trim()) return;
    setPosting(true);
    setRateLimitMsg("");
    try {
      const res = await fetch("/api/tapestry/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentId,
          profileId: profile.id,
          text: text.trim(),
        }),
      });
      if (res.status === 429) {
        setRateLimitMsg("Slow down — max 3 comments per hour");
        return;
      }
      if (res.ok) {
        setText("");
        fetchComments();
        fetchContentInfo();
      }
    } catch {
      // silent fail
    } finally {
      setPosting(false);
    }
  }

  async function handleLikeContent() {
    if (!profile || !contentInfo) return;
    const hasLiked = contentInfo.requestingProfileSocialInfo?.hasLiked;
    const method = hasLiked ? "DELETE" : "POST";
    try {
      await fetch("/api/tapestry/likes", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId: contentId, profileId: profile.id }),
      });
      fetchContentInfo();
    } catch {
      // silent fail
    }
  }

  async function handleLikeComment(commentId: string, hasLiked: boolean) {
    if (!profile) return;
    const method = hasLiked ? "DELETE" : "POST";
    try {
      await fetch("/api/tapestry/likes", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId: commentId, profileId: profile.id }),
      });
      fetchComments();
    } catch {
      // silent fail
    }
  }

  function timeAgo(ts: number): string {
    const diff = Math.floor(Date.now() / 1000) - ts;
    if (diff < 60) return "now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
    return `${Math.floor(diff / 86400)}d`;
  }

  const likeCount = contentInfo?.socialCounts?.likeCount ?? 0;
  const hasLiked = contentInfo?.requestingProfileSocialInfo?.hasLiked ?? false;

  return (
    <div className="rounded-xl border border-border bg-bg-card">
      {/* Header with like button for the game page */}
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold text-text-primary">
          Community ({comments.length})
        </h3>
        {profile && (
          <button
            onClick={handleLikeContent}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition-colors ${
              hasLiked
                ? "bg-gold-primary/15 text-gold-primary"
                : "text-text-muted hover:text-gold-primary hover:bg-gold-primary/10"
            }`}
          >
            <span>{hasLiked ? "♥" : "♡"}</span>
            <span>{likeCount}</span>
          </button>
        )}
      </div>

      {/* Comment input */}
      {profile ? (
        <div className="flex gap-2 border-b border-border p-3">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handlePost();
              }
            }}
            placeholder="Write a comment..."
            maxLength={280}
            className="flex-1 rounded-lg border border-border bg-bg-dark px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted/50 focus:border-gold-primary focus:outline-none"
          />
          <button
            onClick={handlePost}
            disabled={posting || !text.trim()}
            className="rounded-lg bg-gold-primary px-3 py-1.5 text-xs font-semibold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50"
          >
            {posting ? "..." : "Post"}
          </button>
        </div>
      ) : (
        <div className="border-b border-border px-4 py-3 text-xs text-text-muted">
          Connect wallet & set up profile to comment
        </div>
      )}
      {rateLimitMsg && (
        <div className="px-4 py-1.5 text-xs text-red-400">{rateLimitMsg}</div>
      )}

      {/* Comments list */}
      <div className="max-h-72 overflow-y-auto">
        {loading ? (
          <div className="px-4 py-6 text-center text-xs text-text-muted">
            Loading...
          </div>
        ) : comments.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-text-muted">
            No comments yet. Be the first!
          </div>
        ) : (
          <div className="divide-y divide-border">
            {comments.map((c) => {
              const liked =
                c.requestingProfileSocialInfo?.hasLiked ?? false;
              return (
                <div key={c.comment.id} className="px-4 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="text-xs font-medium text-gold-primary">
                        {c.author?.username ?? "anon"}
                      </span>
                      <span className="ml-2 text-xs text-text-muted">
                        {timeAgo(c.comment.created_at)}
                      </span>
                      <p className="mt-0.5 text-sm text-text-primary break-words">
                        {c.comment.text}
                      </p>
                    </div>
                    {profile && (
                      <button
                        onClick={() =>
                          handleLikeComment(c.comment.id, liked)
                        }
                        className={`shrink-0 flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors ${
                          liked
                            ? "text-gold-primary"
                            : "text-text-muted hover:text-gold-primary"
                        }`}
                      >
                        <span>{liked ? "♥" : "♡"}</span>
                        {c.socialCounts.likeCount > 0 && (
                          <span>{c.socialCounts.likeCount}</span>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
