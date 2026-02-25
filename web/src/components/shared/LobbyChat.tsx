"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useProfile } from "@/hooks/useProfile";

interface ChatMessage {
  comment: { id: string; created_at: number; text: string };
  author?: {
    id: string;
    username: string;
    image?: string | null;
  };
  socialCounts: { likeCount: number };
}

interface LobbyChatProps {
  /** Unique content ID, e.g. "lobby:in-between" */
  contentId: string;
  /** Poll interval in ms (default 5000) */
  pollInterval?: number;
}

export function LobbyChat({ contentId, pollInterval = 5000 }: LobbyChatProps) {
  const { profile } = useProfile();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [rateLimitMsg, setRateLimitMsg] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchMessages = useCallback(async () => {
    try {
      const params = new URLSearchParams({ contentId, pageSize: "50" });
      const res = await fetch(`/api/tapestry/comments?${params}`);
      if (res.ok) {
        const data = await res.json();
        // API returns newest first; reverse for chat (oldest at top)
        const msgs: ChatMessage[] = data.comments ?? [];
        setMessages(msgs.reverse());
      }
    } catch {
      // silent
    }
  }, [contentId]);

  // Init content node (requires profile) + first fetch
  useEffect(() => {
    async function init() {
      if (profile?.id) {
        try {
          await fetch("/api/tapestry/content", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: contentId,
              profileId: profile.id,
              properties: [{ key: "type", value: "lobby_chat" }],
            }),
          });
        } catch {
          // ignore
        }
      }
      await fetchMessages();
      setInitialized(true);
    }
    init();
  }, [contentId, profile?.id, fetchMessages]);

  // Auto-poll
  useEffect(() => {
    if (!initialized) return;
    const interval = setInterval(fetchMessages, pollInterval);
    return () => clearInterval(interval);
  }, [initialized, fetchMessages, pollInterval]);

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  async function handleSend() {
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
        setRateLimitMsg("Slow down — max 3 messages per hour");
        return;
      }
      if (res.ok) {
        setText("");
        fetchMessages();
      }
    } catch {
      // silent
    } finally {
      setPosting(false);
    }
  }

  function timeAgo(ts: number): string {
    const diff = Math.floor(Date.now() / 1000) - ts;
    if (diff < 60) return "now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
    return `${Math.floor(diff / 86400)}d`;
  }

  return (
    <div className="rounded-xl border border-border bg-bg-card flex flex-col">
      {/* Header */}
      <div className="border-b border-border px-4 py-2.5">
        <h3 className="text-sm font-semibold text-text-primary">
          Lobby Chat
        </h3>
      </div>

      {/* Messages */}
      <div
        ref={containerRef}
        className="flex-1 overflow-y-auto px-3 py-2 space-y-1"
        style={{ maxHeight: "16rem", minHeight: "8rem" }}
      >
        {!initialized ? (
          <div className="flex items-center justify-center py-6 text-xs text-text-muted">
            Loading...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex items-center justify-center py-6 text-xs text-text-muted">
            No messages yet. Say something!
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.comment.id} className="flex items-baseline gap-1.5 py-0.5">
              <span className="shrink-0 text-xs font-medium text-gold-primary">
                {m.author?.username ?? "anon"}
              </span>
              <span className="text-sm text-text-primary break-words min-w-0">
                {m.comment.text}
              </span>
              <span className="shrink-0 ml-auto text-[10px] text-text-muted">
                {timeAgo(m.comment.created_at)}
              </span>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      {rateLimitMsg && (
        <div className="px-3 py-1.5 text-xs text-red-400">{rateLimitMsg}</div>
      )}
      {profile ? (
        <div className="flex gap-2 border-t border-border px-3 py-2">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Type a message..."
            maxLength={280}
            className="flex-1 rounded-lg border border-border bg-bg-dark px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted/50 focus:border-gold-primary focus:outline-none"
          />
          <button
            onClick={handleSend}
            disabled={posting || !text.trim()}
            className="rounded-lg bg-gold-primary px-3 py-1.5 text-xs font-semibold text-bg-dark transition-colors hover:bg-gold-light disabled:opacity-50"
          >
            {posting ? "..." : "Send"}
          </button>
        </div>
      ) : (
        <div className="border-t border-border px-4 py-2.5 text-xs text-text-muted">
          Connect wallet & set up profile to chat
        </div>
      )}
    </div>
  );
}
