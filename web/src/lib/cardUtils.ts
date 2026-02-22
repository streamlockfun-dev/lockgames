// Card value mapping: A=1, 2-10=face, J=11, Q=12, K=13
export const RANK_NAMES: Record<number, string> = {
  1: "A",
  2: "2",
  3: "3",
  4: "4",
  5: "5",
  6: "6",
  7: "7",
  8: "8",
  9: "9",
  10: "10",
  11: "J",
  12: "Q",
  13: "K",
};

export type Suit = "spades" | "hearts" | "diamonds" | "clubs";

export const SUIT_SYMBOLS: Record<Suit, string> = {
  spades: "\u2660",   // ♠
  hearts: "\u2665",   // ♥
  diamonds: "\u2666", // ♦
  clubs: "\u2663",    // ♣
};

// Red suits use gold, black suits use text-primary
export function isRedSuit(suit: Suit): boolean {
  return suit === "hearts" || suit === "diamonds";
}

// Derive a card rank (1-13) from a byte of randomness
export function deriveCardRank(randomByte: number): number {
  return (randomByte % 13) + 1;
}

// Derive a suit from a byte of randomness
export function deriveSuit(randomByte: number): Suit {
  const suits: Suit[] = ["spades", "hearts", "diamonds", "clubs"];
  return suits[randomByte % 4];
}

// For In-Between: check if card_three is strictly between card_one and card_two
export function isInBetween(
  cardOne: number,
  cardTwo: number,
  cardThree: number
): boolean {
  const lower = Math.min(cardOne, cardTwo);
  const upper = Math.max(cardOne, cardTwo);
  return cardThree > lower && cardThree < upper;
}

// For In-Between: check if card_three hits a post (equals either boundary)
export function hitsPost(
  cardOne: number,
  cardTwo: number,
  cardThree: number
): boolean {
  return cardThree === cardOne || cardThree === cardTwo;
}

// Baccarat card value: A=1, 2-9=face, 10/J/Q/K=0
export function baccaratCardValue(rank: number): number {
  if (rank >= 10) return 0;
  return rank;
}

// Baccarat hand score: sum of card values mod 10
export function baccaratHandScore(ranks: number[]): number {
  const sum = ranks.reduce((acc, r) => acc + baccaratCardValue(r), 0);
  return sum % 10;
}

// Check for natural (8 or 9 on first two cards)
export function isNatural(card1: number, card2: number): boolean {
  const score = baccaratHandScore([card1, card2]);
  return score === 8 || score === 9;
}

// Baccarat Player drawing rule: draw if total <= 5
export function playerShouldDraw(playerScore: number): boolean {
  return playerScore <= 5;
}

// Baccarat Banker drawing tableau
// Returns true if banker should draw, given banker's score and player's third card
export function bankerShouldDraw(
  bankerScore: number,
  playerThirdCard: number | null
): boolean {
  // If player stood (no third card), banker draws on 0-5
  if (playerThirdCard === null) {
    return bankerScore <= 5;
  }

  const p3 = baccaratCardValue(playerThirdCard);

  switch (bankerScore) {
    case 0:
    case 1:
    case 2:
      return true;
    case 3:
      return p3 !== 8;
    case 4:
      return p3 >= 2 && p3 <= 7;
    case 5:
      return p3 >= 4 && p3 <= 7;
    case 6:
      return p3 === 6 || p3 === 7;
    default:
      return false; // 7, 8, 9 — stand
  }
}

// Check if two cards form a pair (same rank)
export function isPair(card1: number, card2: number): boolean {
  return card1 === card2;
}

// Lottery: validate 6 numbers (unique, 1-49, sorted)
export function validateLotteryNumbers(numbers: number[]): boolean {
  if (numbers.length !== 6) return false;
  const unique = new Set(numbers);
  if (unique.size !== 6) return false;
  return numbers.every((n) => n >= 1 && n <= 49);
}

// Count matching numbers between ticket and winning numbers
export function countMatches(
  ticket: number[],
  winningMain: number[],
  bonusNumber: number
): { mainMatches: number; bonusMatch: boolean } {
  const winSet = new Set(winningMain);
  const mainMatches = ticket.filter((n) => winSet.has(n)).length;
  const bonusMatch = ticket.includes(bonusNumber);
  return { mainMatches, bonusMatch };
}

// Determine lottery prize group (1-7, or 0 for no prize)
export function getLotteryPrizeGroup(
  mainMatches: number,
  bonusMatch: boolean
): number {
  if (mainMatches === 6) return 1;
  if (mainMatches === 5 && bonusMatch) return 2;
  if (mainMatches === 5) return 3;
  if (mainMatches === 4 && bonusMatch) return 4;
  if (mainMatches === 4) return 5;
  if (mainMatches === 3 && bonusMatch) return 6;
  if (mainMatches === 3) return 7;
  return 0;
}
