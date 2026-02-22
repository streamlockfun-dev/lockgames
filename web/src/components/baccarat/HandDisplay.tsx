"use client";

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { PlayingCard } from "@/components/shared/PlayingCard";
import { deriveSuit, isNatural, isPair } from "@/lib/cardUtils";
import { truncatePubkey } from "@/lib/solana";
import {
  RoundPhase,
  RoundOutcome,
  PlayerAction,
  type DealtCard,
  type PlayerHand,
} from "@/idl/baccarat";

interface HandDisplayProps {
  playerHands: PlayerHand[];
  dealerHand: DealtCard[];
  dealerScore: number;
  currentPlayerKey: PublicKey | null;
  phase: RoundPhase;
}

export function HandDisplay({
  playerHands,
  dealerHand,
  dealerScore,
  currentPlayerKey,
  phase,
}: HandDisplayProps) {
  const isRevealing = phase === RoundPhase.Revealing || phase === RoundPhase.Resolved;
  const isResolved = phase === RoundPhase.Resolved;
  const showDealerCards = isRevealing;

  // Staggered dealer card reveal
  const [dealerRevealed, setDealerRevealed] = useState(0);
  useEffect(() => {
    if (!showDealerCards) {
      setDealerRevealed(0);
      return;
    }
    let count = 0;
    let timer: ReturnType<typeof setTimeout>;
    function revealNext() {
      count++;
      setDealerRevealed(count);
      if (count < dealerHand.length) {
        timer = setTimeout(revealNext, 400);
      }
    }
    timer = setTimeout(revealNext, 300);
    return () => clearTimeout(timer);
  }, [showDealerCards, dealerHand.length]);

  const dealerNatural =
    dealerHand.length >= 2 && isNatural(dealerHand[0].rank, dealerHand[1].rank);
  const dealerPair =
    dealerHand.length >= 2 && isPair(dealerHand[0].rank, dealerHand[1].rank);

  return (
    <div className="space-y-4">
      {/* Dealer Hand */}
      <div
        className={`rounded-xl border p-4 text-center transition-all ${
          isResolved
            ? "border-red-light/50 bg-red-primary/5"
            : "border-border bg-bg-card"
        }`}
      >
        <div className="mb-2 flex items-center justify-center gap-2">
          <h3 className="text-sm font-semibold text-red-light">Dealer</h3>
          {isRevealing && dealerRevealed >= dealerHand.length && (
            <span
              className={`score-reveal inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${
                dealerNatural
                  ? "bg-gold-primary text-bg-dark natural-glow"
                  : "bg-red-primary/20 text-red-light"
              }`}
            >
              {dealerScore}
            </span>
          )}
        </div>

        <div className="flex items-center justify-center gap-2">
          {dealerHand.map((card, i) => {
            const cardRevealed = showDealerCards && dealerRevealed > i;
            return (
              <PlayingCard
                key={`dealer-${i}`}
                rank={cardRevealed ? card.rank : undefined}
                suit={cardRevealed ? deriveSuit(card.suitByte) : undefined}
                faceUp={cardRevealed}
                size="lg"
                animate={showDealerCards}
              />
            );
          })}
        </div>

        {isResolved && (
          <div className="mt-2 flex items-center justify-center gap-1.5">
            {dealerNatural && (
              <span className="rounded bg-gold-primary/20 px-2 py-0.5 text-[10px] font-bold text-gold-primary">
                Natural {dealerScore}
              </span>
            )}
            {dealerPair && (
              <span className="rounded bg-gold-light/20 px-2 py-0.5 text-[10px] font-bold text-gold-light pair-sparkle">
                Pair
              </span>
            )}
          </div>
        )}
      </div>

      {/* Player Hands Grid */}
      <div className={`grid gap-3 ${playerHands.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"}`}>
        {playerHands.map((hand, idx) => {
          const isMe =
            currentPlayerKey != null && hand.player.equals(currentPlayerKey);
          const showCards = isMe || isRevealing;
          const handNatural =
            hand.cards.length >= 2 &&
            isNatural(hand.cards[0].rank, hand.cards[1].rank);
          const handPair =
            hand.cards.length >= 2 && isPair(hand.cards[0].rank, hand.cards[1].rank);

          const won = hand.outcome === RoundOutcome.Win;
          const lost = hand.outcome === RoundOutcome.Lose;
          const tied = hand.outcome === RoundOutcome.Tie;

          return (
            <div
              key={`hand-${idx}`}
              className={`rounded-xl border p-4 text-center transition-all ${
                isResolved && won
                  ? "border-green-win/50 bg-green-win/5 win-glow"
                  : isResolved && tied
                    ? "border-gold-primary/50 bg-gold-primary/5"
                    : isResolved && lost
                      ? "border-red-light/30 bg-red-primary/5 loss-glow"
                      : isMe
                        ? "border-gold-primary/40 bg-gold-primary/5"
                        : "border-border bg-bg-card"
              }`}
            >
              <div className="mb-2 flex items-center justify-center gap-2">
                <h3
                  className={`text-sm font-semibold ${
                    isMe ? "text-gold-primary" : "text-text-primary"
                  }`}
                >
                  {isMe ? "You" : truncatePubkey(hand.player.toBase58())}
                </h3>
                {(showCards || isRevealing) && (
                  <span
                    className={`score-reveal inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold ${
                      handNatural
                        ? "bg-gold-primary text-bg-dark natural-glow"
                        : isMe
                          ? "bg-gold-primary/20 text-gold-primary"
                          : "bg-bg-surface text-text-primary"
                    }`}
                  >
                    {hand.score}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-center gap-2">
                {hand.cards.map((card, i) => (
                  <PlayingCard
                    key={`p${idx}-c${i}`}
                    rank={card.rank}
                    suit={deriveSuit(card.suitByte)}
                    faceUp={showCards}
                    size={playerHands.length <= 2 ? "lg" : "md"}
                    animate={isRevealing && !isMe}
                  />
                ))}
              </div>

              {/* Status line */}
              <div className="mt-2">
                {isResolved && hand.outcome && (
                  <span
                    className={`text-xs font-bold ${
                      won
                        ? "text-green-win"
                        : tied
                          ? "text-gold-primary"
                          : "text-red-light"
                    }`}
                  >
                    {won ? "Won!" : tied ? "Tie" : "Lost"}
                    {" — "}
                    {hand.score} vs {dealerScore}
                  </span>
                )}
                {!isResolved && !isMe && (
                  <span className="text-[10px] text-text-muted">
                    {hand.action === PlayerAction.Waiting
                      ? "Deciding..."
                      : hand.action === PlayerAction.Draw
                        ? "Drew a card"
                        : "Standing"}
                  </span>
                )}
                {isRevealing && (
                  <div className="mt-1 flex items-center justify-center gap-1.5">
                    {handNatural && (
                      <span className="rounded bg-gold-primary/20 px-2 py-0.5 text-[10px] font-bold text-gold-primary">
                        Natural {hand.score}
                      </span>
                    )}
                    {handPair && (
                      <span className="rounded bg-gold-light/20 px-2 py-0.5 text-[10px] font-bold text-gold-light pair-sparkle">
                        Pair
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
