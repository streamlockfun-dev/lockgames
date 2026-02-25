# PRD: On-Chain Casino — In-Between, Lottery & Baccarat
**Version:** 1.0  
**Stack:** Next.js 14 (App Router) · TypeScript · Tailwind CSS · Anchor · MagicBlock ER / PER / VRF  
**Network:** Solana Mainnet (Devnet for development)  
**Currency:** SOL (native)  
**Theme:** Dark protocol aesthetic — red & gold accents

---

## 1. Product Overview

A unified on-chain casino web application housing three games under one lobby. All game logic lives in Solana smart contracts (Anchor programs). MagicBlock primitives handle speed, privacy, and randomness. The frontend is a Next.js 14 App Router application styled with Tailwind CSS in a dark protocol palette (deep reds, gold accents, dark backgrounds). Players connect via Solana Wallet Adapter (any wallet).

### 1.1 Design System

```
Colors:
  --red-primary:    #C0392B   (deep red)
  --red-light:      #E74C3C
  --gold-primary:   #D4AF37   (classic gold)
  --gold-light:     #F1C40F
  --bg-dark:        #0D0D0D
  --bg-card:        #1A1A1A
  --bg-surface:     #242424
  --text-primary:   #F5F5F5
  --text-muted:     #888888
  --border:         #2E2E2E

Fonts: Inter (UI) + Space Grotesk (display/headers, protocol feel)

Card suits rendered with unicode: ♠ ♥ ♦ ♣
Red suits (♥ ♦) use --gold-primary. Black suits (♠ ♣) use --text-primary.
```

### 1.2 App Structure

```
/                         → Lobby (game selection)
/games/in-between         → In-Between game
/games/lottery            → Lottery
/games/baccarat           → Baccarat
/api/...                  → Next.js API routes (keeper/cron triggers)
```

### 1.3 Shared Components (build once, reuse across all games)

- `<WalletButton />` — connect/disconnect, shows truncated pubkey + SOL balance
- `<GameCard />` — lobby card with game name, description, live pot/stats
- `<PlayingCard />` — renders a single card (rank + suit), with flip animation
- `<TransactionToast />` — success/error toast with Solscan link
- `<PotDisplay />` — animated SOL balance display
- `<CountdownTimer />` — used by Lottery for daily draw
- `<LoadingSpinner />` — generic async state indicator
- `<RulesModal />` — per-game rules overlay

---

## 2. Game 1: In-Between

### 2.1 Overview

Multiplayer card game. Players join a shared table, each chips in SOL to form a pot, then take turns betting on whether a third card's value falls between two dealt cards. Ace = 1 (low), King = 13 (high). Suits are irrelevant.

### 2.2 MagicBlock Architecture

| Layer | Purpose |
|---|---|
| **VRF** | Provably fair card draws (2 opening cards + 1 resolution card per turn) |
| **ER** | Session-level speed for betting interactions, turn transitions, pot updates |
| **PER** | Not required (all cards are face-up, no hidden state between players) |

### 2.3 On-Chain Program: `in_between`

#### Accounts

```rust
// Table — one per game session
pub struct Table {
    pub table_id: u64,
    pub players: Vec<Pubkey>,          // max 8 players
    pub buy_in_amount: u64,            // lamports, set at creation
    pub pot: u64,                      // current pot in lamports
    pub current_turn_index: u8,        // which player's turn
    pub state: TableState,
    pub bump: u8,
}

pub enum TableState {
    WaitingForPlayers,
    Active,
    Finished,
}

// Turn — one per active turn
pub struct Turn {
    pub table_id: u64,
    pub player: Pubkey,
    pub card_one: u8,                  // 1–13
    pub card_two: u8,                  // 1–13
    pub card_three: Option<u8>,        // set after VRF resolves
    pub bet_amount: u64,               // lamports
    pub state: TurnState,
    pub bump: u8,
}

pub enum TurnState {
    CardsDealt,      // card_one and card_two set, awaiting bet
    BetPlaced,       // bet locked in, VRF requested
    Resolved,        // card_three set, outcome determined
}
```

#### Instructions

```
create_table(table_id, buy_in_amount, max_players)
  → Creates Table PDA, sets state to WaitingForPlayers
  → Creator auto-joins and pays buy_in_amount into escrow

join_table(table_id)
  → Player pays buy_in_amount into escrow
  → Appended to players[]
  → When all seats filled (or host starts): table.state = Active, delegate accounts to ER

start_turn(table_id)
  → Creates Turn PDA for current_turn_index player
  → Requests VRF randomness for card_one and card_two
  → VRF callback: sets card_one, card_two on Turn, state → CardsDealt

place_bet(table_id, bet_amount)
  → Signer must be current turn's player
  → Validates: bet_amount <= pot
  → Locks bet, sets TurnState → BetPlaced
  → Requests VRF for card_three

callback_resolve_turn(table_id, randomness: [u8; 32])
  → VRF callback — only callable by VRF program identity
  → Derives card_three from randomness (1–13)
  → Evaluates outcome:
      IF card_three strictly between card_one and card_two:
          player withdraws bet_amount from pot
      ELSE IF card_three == card_one OR card_three == card_two:
          player pays 2 * bet_amount INTO pot (post-turn penalty rule)
      ELSE:
          player pays bet_amount INTO pot
  → Advances current_turn_index (wraps around)
  → If pot == 0: table.state = Finished, undelegate from ER, settle to L1

close_table(table_id)
  → Only when table.state == Finished or emergency timeout
  → Returns any remaining pot dust to players proportionally

```

#### Game Logic Notes

- Card values are mapped: A=1, 2–10=face value, J=11, Q=12, K=13
- "In-between" is strictly exclusive: card_three must be > lower and < upper
- A pair deal (card_one == card_two) is valid — the player can still bet, but there is zero possible "in-between" value, so any card resolves as a loss (or a hit-the-post if it matches either card)
- Turn timeout: if a player does not place_bet within 60 seconds on-chain (enforced by timestamp check), any player can call `timeout_turn` to skip them and advance the turn
- Max players per table: 8
- Min buy-in: configurable per table (suggest 0.1 SOL minimum for meaningful pots)

### 2.4 Frontend: `/games/in-between`

#### Pages & States

```
/games/in-between
  → Lobby view: list of open tables with pot size, player count, buy-in
  → "Create Table" modal: set buy-in amount, max players
  → Join table → enters waiting room

/games/in-between/[tableId]
  → Active table view
```

#### Table View UI Layout

```
┌─────────────────────────────────────────────────┐
│  🀫 IN-BETWEEN          Pot: 2.40 SOL   [Rules] │
├─────────────────────────────────────────────────┤
│                                                  │
│   Player Seats (row of avatars + pubkeys)        │
│   Current turn highlighted in gold               │
│                                                  │
│   ┌──────────┐   ?   ┌──────────┐               │
│   │   [7♠]  │  ←→   │   [K♥]  │               │
│   └──────────┘       └──────────┘               │
│                                                  │
│   Third card zone (flips in after VRF)           │
│                                                  │
│   Bet slider: [────●────────] 1.20 SOL           │
│                                                  │
│   [Place Bet]      [Whole Pot!]                  │
│                                                  │
│   Turn log (last 5 outcomes, scrollable)         │
└─────────────────────────────────────────────────┘
```

#### Key UX Details

- Cards animate with a flip effect when dealt (CSS 3D transform, ~300ms)
- After VRF resolves: third card flips in, then win/loss overlay pulses (green glow for win, red flash for loss)
- Pot number animates (count-up/count-down) on every change
- "Whole Pot!" button auto-fills the bet slider to current pot amount and adds a warning tooltip about the double-penalty rule
- Current player's seat is highlighted with a gold border; their bet UI is active, all others are dimmed
- Real-time turn updates via Solana account subscription (WebSocket on ER RPC endpoint)

---

## 3. Game 2: Lottery (TOTO-Style)

### 3.1 Overview

Daily lottery. Players buy tickets selecting numbers. Each day, 3 winners are drawn via VRF. Ticket revenue contributes to the prize pool. Winner selection is inspired by Singapore TOTO: players pick 6 numbers from 1–49; the draw selects 6 winning numbers + 1 bonus number. Prize tiers exist for different match levels.

### 3.2 MagicBlock Architecture

| Layer | Purpose |
|---|---|
| **VRF** | Daily draw of 6 winning numbers + 1 bonus number, provably fair |
| **ER** | Optional — can be used to batch high-frequency ticket purchases at zero gas |
| **PER** | Not required (ticket numbers are public, draw is public) |

### 3.3 Prize Structure

```
Group 1 (Jackpot):   Match all 6 numbers          → 38% of prize pool
Group 2:             Match 5 + bonus               → 8% of prize pool
Group 3:             Match 5                       → 5.5% of prize pool
Group 4:             Match 4 + bonus               → 3% of prize pool
Group 5:             Match 4                       → Fixed 0.01 SOL per winner
Group 6:             Match 3 + bonus               → Fixed 0.005 SOL per winner
Group 7:             Match 3                       → Fixed 0.003 SOL per winner

Remainder (if no jackpot winner): rolls over to next draw
```

### 3.4 Ticket Pricing & Revenue Split

```
Ticket price: 0.01 SOL
Revenue split per ticket:
  70% → Prize pool
  20% → Platform treasury (operational costs)
  10% → Rollover reserve (jackpot guarantee fund)
```

### 3.5 On-Chain Program: `lottery`

#### Accounts

```rust
// DrawState — singleton per draw cycle
pub struct DrawState {
    pub draw_id: u64,
    pub draw_timestamp: i64,          // Unix timestamp of scheduled draw
    pub ticket_count: u64,
    pub prize_pool: u64,              // lamports accumulated
    pub winning_numbers: Option<[u8; 7]>,  // [n1,n2,n3,n4,n5,n6,bonus]
    pub state: DrawPhase,
    pub bump: u8,
}

pub enum DrawPhase {
    Open,        // accepting tickets
    Drawing,     // VRF requested, awaiting callback
    Claiming,    // winners can claim (72h window)
    Closed,      // unclaimed prizes sent to next pool
}

// Ticket — one PDA per purchase
pub struct Ticket {
    pub draw_id: u64,
    pub owner: Pubkey,
    pub numbers: [u8; 6],            // sorted, 1–49, unique
    pub claimed: bool,
    pub bump: u8,
}
```

#### Instructions

```
buy_ticket(draw_id, numbers: [u8; 6])
  → Validates: draw.state == Open, numbers are valid (6 unique, 1–49)
  → Player pays 0.01 SOL
  → 70% goes to prize_pool, 20% to treasury PDA, 10% to reserve PDA
  → Creates Ticket PDA

trigger_draw(draw_id)
  → Permissionless — anyone can call after draw_timestamp has passed
  → Validates: draw.state == Open, Clock::get() >= draw_timestamp
  → Sets draw.state = Drawing
  → Requests VRF randomness

callback_draw(draw_id, randomness: [u8; 32])
  → VRF callback only
  → Derives 7 unique numbers (1–49) from randomness using rejection sampling
  → Stores as winning_numbers
  → Sets draw.state = Claiming
  → Initializes next DrawState with draw_timestamp = now + 86400 (24h)
  → Emits event with winning numbers

claim_prize(draw_id, ticket_bump)
  → Player submits their Ticket PDA
  → On-chain: compute match count against winning_numbers
  → Determine prize tier and amount
  → Transfer SOL from prize_pool to player
  → Sets ticket.claimed = true

close_draw(draw_id)
  → After claiming window (72h), move unclaimed amounts to next pool
  → Sets draw.state = Closed
```

#### Draw Number Generation Logic

```rust
// In callback_draw — derive 7 unique numbers from 32-byte VRF seed
fn derive_lottery_numbers(randomness: [u8; 32]) -> [u8; 7] {
    // Use SHA-256 expansion + rejection sampling
    // Fisher-Yates shuffle on 1..=49 seeded from randomness
    // First 6 = main numbers (sorted), 7th = bonus
}
```

### 3.6 Daily Crank

A Next.js API route `/api/cron/lottery-draw` calls `trigger_draw` when draw time has passed (e.g. every 5 minutes). This route is triggered by an external cron such as [cron-job.org](https://cron-job.org/en/) (POST with `Authorization: Bearer <CRON_SECRET>`). The instruction is permissionless on-chain — if the cron fails, any user can trigger it manually from the UI.

### 3.7 Frontend: `/games/lottery`

#### UI Layout

```
┌─────────────────────────────────────────────────┐
│  🎱 TOTO LOTTERY                       [Rules]  │
├─────────────────────────────────────────────────┤
│  Draw #1042    Next draw in: 14:23:07           │
│  Prize Pool: 12.40 SOL                          │
├─────────────────────────────────────────────────┤
│  Pick 6 numbers (1–49):                         │
│                                                  │
│  [ 1][ 2][ 3]...[49]  (number grid, selectable) │
│  Selected: 7 · 14 · 21 · 33 · 40 · 48          │
│                                                  │
│  [Quick Pick]           [Buy Ticket — 0.01 SOL] │
├─────────────────────────────────────────────────┤
│  Last Draw Results (Draw #1041):                │
│  Main: 03 · 11 · 22 · 35 · 41 · 47  Bonus: 18  │
│  Jackpot: No winner (rolled over)               │
│  Group 5 winners: 3                             │
├─────────────────────────────────────────────────┤
│  Your Tickets (this draw):                      │
│  #1: 07-14-21-33-40-48   [Check]               │
└─────────────────────────────────────────────────┘
```

#### Key UX Details

- Number grid: 7 rows × 7 cols (1–49), gold highlight on selected, red on winning numbers after draw
- Quick Pick button: randomly selects 6 numbers client-side using `crypto.getRandomValues`
- Countdown timer to next draw, synced from on-chain `draw_timestamp`
- After draw: animate winning numbers appearing one by one (slot-machine reveal, 500ms per number)
- Claiming: if player holds a winning ticket, a "Claim Prize" button appears with tier and SOL amount
- Draw history table: last 10 draws, winning numbers, prize pool, jackpot status

---

## 4. Game 3: Baccarat Social Variant

### 4.1 Overview

Multiplayer social baccarat. One player acts as Banker per round. Others bet on Player hand or Banker hand (or Tie). Standard baccarat rules apply (closest to 9 wins). Cards are hidden until reveal. Banker rotates based on outcome. Special bonuses for Natural 9 and Pairs. Dark protocol aesthetic makes this the flagship game.

### 4.2 MagicBlock Architecture

| Layer | Purpose |
|---|---|
| **VRF** | Provably fair card dealing — 4 cards (2 for Player, 2 for Banker) + optional draw cards |
| **PER** | Card hands are encrypted in TEE until reveal — prevents front-running bets after seeing hands |
| **ER** | Session speed for betting phase, banker rotation, bonus resolution |

All three primitives are used together. This is the most complex game technically.

### 4.3 Baccarat Rules Reference

```
Card values:
  Ace = 1, 2–9 = face value, 10/J/Q/K = 0

Hand value = sum of cards mod 10

Natural: either hand totals 8 or 9 on initial 2 cards → immediate result, no draw

Drawing rules (only if no natural):
  Player draws if hand total ≤ 5
  Banker draw depends on Banker total AND Player's third card (standard tableau)

Outcomes:
  Banker wins → Players who bet Banker collect, Players who bet Player pay Banker
  Player wins → Banker pays out to all who bet Player
  Tie → Bets push (returned), or Tie betters collect

Payout ratios (this variant — no house cut):
  Bet on Banker win → 1:1
  Bet on Player win → 1:1
  Bet on Tie → 8:1
  Natural 9 bonus → 2x payout on winning side
  Pair bonus (either starting hand is a pair) → 11:1 side bet
```

### 4.4 On-Chain Program: `baccarat`

#### Accounts

```rust
// Table
pub struct BaccaratTable {
    pub table_id: u64,
    pub players: Vec<Pubkey>,          // max 7 players (1 banker + 6 bettors)
    pub banker: Pubkey,
    pub banker_win_streak: u8,
    pub banker_loss_streak: u8,
    pub rotation_mode: RotationMode,
    pub max_bet: u64,                  // lamports, Banker's cap on total exposure
    pub state: TableState,
    pub bump: u8,
}

pub enum RotationMode {
    OnLoss,         // Banker rotates if they lose
    EveryRound,     // Banker rotates after every round regardless
}

pub enum TableState {
    WaitingForPlayers,
    BettingOpen,
    Dealing,         // VRF requested, hands in TEE
    Revealing,       // Hands committed back, resolution pending
    Resolved,
}

// Round
pub struct Round {
    pub table_id: u64,
    pub round_number: u64,
    pub banker: Pubkey,
    pub bets: Vec<PlayerBet>,          // all placed bets
    pub player_hand: Option<[u8; 3]>,  // up to 3 cards
    pub banker_hand: Option<[u8; 3]>,
    pub player_score: Option<u8>,
    pub banker_score: Option<u8>,
    pub result: Option<RoundResult>,
    pub state: RoundState,
    pub bump: u8,
}

pub struct PlayerBet {
    pub player: Pubkey,
    pub bet_target: BetTarget,
    pub amount: u64,
    pub pair_side_bet: Option<PairSide>,  // optional side bet
    pub pair_bet_amount: Option<u64>,
}

pub enum BetTarget { Banker, Player, Tie }
pub enum PairSide { PlayerPair, BankerPair }
pub enum RoundResult { BankerWins, PlayerWins, Tie }
```

#### Instructions

```
create_table(table_id, rotation_mode, max_bet)
  → Creator becomes first Banker
  → Delegates table + round accounts to PER (TEE validator)

join_table(table_id)
  → Player joins as bettor
  → Max 6 bettors (7 total including banker)

open_betting(table_id)
  → Banker calls to start betting phase
  → Sets state = BettingOpen
  → Starts 30-second on-chain timer

place_bet(table_id, bet_target, amount, pair_side_bet?, pair_bet_amount?)
  → Validate: state == BettingOpen, amount <= max_bet, player has enough SOL
  → Validate: Banker has enough SOL to cover potential total exposure
  → Lock SOL in escrow
  → Append to round.bets[]

request_deal(table_id)
  → Callable by Banker after betting closes (or timer expires)
  → Sets state = Dealing
  → Requests VRF for 4 cards (and up to 2 more draw cards)
  → Cards are stored in TEE-encrypted PER accounts — not readable by any player until reveal

callback_deal(table_id, randomness: [u8; 32])
  → VRF callback inside TEE
  → Maps randomness to card values:
      card_1 → Player card 1
      card_2 → Banker card 1
      card_3 → Player card 2
      card_4 → Banker card 2
      card_5 → Player draw card (if applicable)
      card_6 → Banker draw card (if applicable)
  → Applies baccarat drawing tableau to determine if draw cards are needed
  → Computes final scores
  → Stores hands in permission-gated PER accounts (neither player can read before reveal)
  → Sets state = Revealing

reveal_and_resolve(table_id)
  → Lifts PER permissions on hand accounts (makes them public)
  → Commits hand data back to L1
  → Evaluates result: BankerWins / PlayerWins / Tie
  → Checks for Natural 9 (either hand = 9 on first 2 cards)
  → Checks for Pairs (first 2 cards of either hand are same rank)
  → Distributes SOL:
      Winning bettors receive from Banker's escrow (or pot)
      Losing bettors' escrow goes to Banker
      Tie bettors: push (return) unless result is Tie (8:1)
      Natural 9 bonus: 2x on winning payout
      Pair side bet: 11:1 from house reserve
  → Evaluates banker rotation:
      RotationMode::OnLoss AND result == PlayerWins → rotate_banker()
      RotationMode::EveryRound → rotate_banker()
  → Sets state = Resolved → loops back to BettingOpen for next round

rotate_banker()
  → next player in players[] becomes banker (circular)
  → Updates table.banker
  → Emits event

emergency_exit(table_id)
  → Any player can call if no action for 5 minutes
  → Returns all escrowed SOL to respective depositors
  → Undelegate from PER/ER, settle to L1
```

#### Pair Side Bet Reserve

Because Pair payouts (11:1) can exceed what the Banker has, a separate `pair_reserve` PDA is funded by the platform treasury. Each round, a small % of pair bet amounts flows into this reserve. The reserve is the counterparty for Pair payouts, not the Banker.

#### Max Bet / Loss Cap Logic

```
Banker sets max_bet at table creation.
Before any bettor can place_bet:
  total_potential_exposure = sum of all bets against Banker (BetTarget::Player + BetTarget::Tie×8)
  validate: total_potential_exposure <= Banker's locked collateral
If Banker's collateral would be exceeded, new bets are rejected until the round starts.
```

### 4.5 Frontend: `/games/baccarat`

#### UI Layout

```
┌─────────────────────────────────────────────────────────────┐
│  🀇 BACCARAT                  Table #3      [Rules]         │
├─────────────────────────────────────────────────────────────┤
│  Banker: @wallet...xyz    Win streak: 3    Max bet: 0.5 SOL │
├───────────────────────────┬─────────────────────────────────┤
│   PLAYER HAND             │   BANKER HAND                   │
│   ┌────┐ ┌────┐           │   ┌────┐ ┌────┐                │
│   │ 🂠  │ │ 🂡  │  Score:?  │   │ 🂢  │ │ 🂣  │  Score: ?   │
│   └────┘ └────┘           │   └────┘ └────┘                │
│                           │                                  │
│   [Bet Player]            │   [Bet Banker]   [Bet Tie 8:1]  │
├───────────────────────────┴─────────────────────────────────┤
│  Your bet: [Banker] 0.3 SOL    Side bet: [Player Pair] 0.05 │
│  Bet amount: [─────●─────────────] 0.30 SOL                 │
│                                          [Confirm Bet]       │
├─────────────────────────────────────────────────────────────┤
│  Players at table:                                           │
│  @aaa...  Bet: Player 0.5    @bbb...  Bet: Banker 0.2       │
│  @ccc...  Bet: Tie 0.1       @ddd...  Waiting...            │
├─────────────────────────────────────────────────────────────┤
│  Round History:                                              │
│  R#12: Banker wins (Natural 9) — Banker: +1.2 SOL           │
│  R#11: Player wins — Banker rotated                         │
└─────────────────────────────────────────────────────────────┘
```

#### Key UX Details

- Cards are shown face-down (red back design) during Dealing phase; face-up at Reveal
- Face-up reveal is animated: each card flips with a 3D CSS transform, staggered 200ms apart
- Score appears after all cards are revealed, with a "Natural!" burst animation if applicable
- Banker seat is visually distinct — gold border, crown emoji, displayed prominently
- Rotation event: animated crown passes from old Banker to new Banker seat
- Pair bonus indicator: if a pair is detected, golden sparkle animation on that hand
- Betting timer: visible countdown bar (30 seconds), dims non-active bettors when time is up
- Real-time updates via ER WebSocket subscription

---

## 5. Shared Technical Architecture

### 5.1 Repository Structure

```
/
├── app/                          # Next.js App Router
│   ├── layout.tsx                # Root layout (WalletProvider, theme)
│   ├── page.tsx                  # Lobby
│   ├── games/
│   │   ├── in-between/
│   │   │   ├── page.tsx          # Table list
│   │   │   └── [tableId]/page.tsx
│   │   ├── lottery/
│   │   │   └── page.tsx
│   │   └── baccarat/
│   │       ├── page.tsx          # Table list
│   │       └── [tableId]/page.tsx
│   └── api/
│       └── cron/
│           └── lottery-draw/route.ts
├── components/
│   ├── shared/                   # WalletButton, PlayingCard, PotDisplay, etc.
│   ├── in-between/               # Table, TurnView, BetSlider
│   ├── lottery/                  # NumberGrid, DrawReveal, TicketList
│   └── baccarat/                 # HandDisplay, BetPanel, BankerSeat
├── hooks/
│   ├── useInBetween.ts           # Game state + instructions
│   ├── useLottery.ts
│   ├── useBaccarat.ts
│   └── useWalletBalance.ts
├── programs/                     # Anchor programs (Rust)
│   ├── in_between/
│   ├── lottery/
│   └── baccarat/
├── lib/
│   ├── magicblock.ts             # ER/PER/VRF SDK wrappers
│   ├── solana.ts                 # Connection, constants, helpers
│   └── cardUtils.ts             # Card mapping, baccarat tableau
├── idl/                          # Generated Anchor IDLs
└── constants/
    └── index.ts                  # Program IDs, ER validators, VRF queue
```

### 5.2 Key Dependencies

```json
{
  "dependencies": {
    "next": "14.x",
    "@solana/wallet-adapter-react": "^0.15.x",
    "@solana/wallet-adapter-wallets": "^0.19.x",
    "@solana/web3.js": "^1.95.x",
    "@coral-xyz/anchor": "^0.32.x",
    "@magicblock-labs/ephemeral-rollups-sdk": ">=0.8.0",
    "ephemeral_vrf_sdk": "latest",
    "framer-motion": "^11.x",
    "tailwindcss": "^3.x",
    "typescript": "^5.x"
  }
}
```

### 5.3 MagicBlock Configuration

```typescript
// lib/magicblock.ts

export const ER_VALIDATORS = {
  mainnet: {
    asia: { endpoint: 'as.magicblock.app',   pubkey: 'MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57' },
    eu:   { endpoint: 'eu.magicblock.app',   pubkey: 'MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e' },
    us:   { endpoint: 'us.magicblock.app',   pubkey: 'MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd' },
  },
  devnet: {
    asia: { endpoint: 'devnet-as.magicblock.app', pubkey: 'MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57' },
    eu:   { endpoint: 'devnet-eu.magicblock.app', pubkey: 'MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e' },
    us:   { endpoint: 'devnet-us.magicblock.app', pubkey: 'MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd' },
  },
  tee: {
    endpoint: 'tee.magicblock.app',
    pubkey: 'FnE6VJT5QNZdedZPnCoLsARgBwoE6DeJNjBs2H1gySXA',
  },
} as const

export const VRF_QUEUE = 'ephemeral_vrf_sdk.consts.DEFAULT_QUEUE' // use SDK constant

export const DELEGATION_PROGRAM_ID = 'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'
export const PERMISSION_PROGRAM_ID  = 'ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1'

// For baccarat: TEE endpoint requires auth token per session
export async function getTeeAuthToken(wallet, signMessage) {
  // verifyTeeRpcIntegrity + getAuthToken from SDK
}
```

### 5.4 Wallet Setup

```tsx
// app/layout.tsx
// Wrap with:
// <ConnectionProvider endpoint={RPC_ENDPOINT}>
//   <WalletProvider wallets={[]} autoConnect>
//     <WalletModalProvider>
//       {children}
//     </WalletModalProvider>
//   </WalletProvider>
// </ConnectionProvider>
//
// Use wallet-adapter-wallets with default detection (all wallets supported)
// RPC_ENDPOINT: env var NEXT_PUBLIC_RPC_ENDPOINT (Helius or Triton recommended)
```

### 5.5 Environment Variables

```bash
NEXT_PUBLIC_RPC_ENDPOINT=            # Solana RPC (Helius/Triton recommended)
NEXT_PUBLIC_ER_REGION=us             # Default ER region
NEXT_PUBLIC_CLUSTER=devnet           # devnet | mainnet-beta
NEXT_PUBLIC_IN_BETWEEN_PROGRAM_ID=
NEXT_PUBLIC_LOTTERY_PROGRAM_ID=
NEXT_PUBLIC_BACCARAT_PROGRAM_ID=
LOTTERY_DRAW_CRON_SECRET=            # Server-side: secure the cron endpoint
```

### 5.6 Real-Time State Updates

All active game views subscribe to account changes via `connection.onAccountChange()` pointed at the ER RPC endpoint (not Solana mainnet). This gives sub-50ms UI updates during active sessions. On session end (undelegate), switch subscription back to mainnet RPC.

---

## 6. Build Order & Milestones

Build in this sequence — each game builds on the patterns of the previous.

### Phase 1 — Foundation (Week 1–2)
- [ ] Next.js 14 app scaffold with App Router, Tailwind, TypeScript
- [ ] Wallet Adapter integration (all wallets)
- [ ] Shared components: WalletButton, PlayingCard, PotDisplay, TransactionToast, GameCard
- [ ] Lobby page (`/`) with static game cards
- [ ] MagicBlock SDK wrappers (`lib/magicblock.ts`)
- [ ] Protocol theme design system in `tailwind.config.ts`

### Phase 2 — Lottery (Week 2–3)
- [ ] `lottery` Anchor program: `buy_ticket`, `trigger_draw`, `callback_draw`, `claim_prize`
- [ ] VRF integration for draw number generation
- [ ] Number grid UI, Quick Pick, ticket display
- [ ] Countdown timer, draw reveal animation
- [ ] `/api/cron/lottery-draw` keeper route

### Phase 3 — In-Between (Week 3–4)
- [ ] `in_between` Anchor program: full instruction set
- [ ] VRF integration for card deals
- [ ] ER delegation for table sessions
- [ ] Table lobby + join flow
- [ ] Active table UI: card flip animations, bet slider, turn log

### Phase 4 — Baccarat (Week 5–6)
- [ ] `baccarat` Anchor program: full instruction set + baccarat tableau
- [ ] VRF + PER integration (TEE validator, Permission Program)
- [ ] TEE auth token flow for baccarat sessions
- [ ] Banker/Player hand displays (face-down → reveal)
- [ ] Betting panel, pair side bet, banker rotation animation
- [ ] Pair reserve PDA setup

### Phase 5 — Polish & Launch (Week 7)
- [ ] Cross-game: round history, player stats
- [ ] Mobile-responsive layout (priority: Baccarat and Lottery)
- [ ] Error states, empty states, loading skeletons
- [ ] Devnet end-to-end testing all three games
- [ ] Security review: escrow math, VRF callback guards, PER permission correctness
- [ ] Mainnet deployment

---

## 7. Security Considerations

**VRF Callback Guard:** All `callback_*` instructions must validate that the caller is `ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY`. This prevents anyone from calling the callback directly and injecting a fake randomness value.

**PER Callback Guard (Baccarat):** The `reveal_and_resolve` instruction must be guarded so it can only execute after VRF has fulfilled and the TEE has committed the hands. Use `require!(round.state == RoundState::Revealing)`.

**Bet Timing:** `place_bet` must reject if `round.state != RoundState::BettingOpen`. After VRF is requested (Dealing state), no new bets can be placed. This prevents any player from seeing card results before betting.

**Escrow Integrity:** All player SOL must flow into program-controlled PDAs, never into an admin wallet. Payout logic must be atomic — if any transfer fails, the instruction fails entirely (Anchor's error handling enforces this).

**Overflow:** Use checked arithmetic (`u64::checked_add`, `checked_mul`) everywhere money is involved. Solana's BPF will panic on overflow in debug mode but silently wrap in release — checked math is mandatory.

**Timeout Handling:** Every game with an active session must have an `emergency_exit` or `timeout` instruction that any player can call after a defined inactivity period. This prevents funds being locked if a player goes offline.

**Front-Running (Baccarat):** The PER layer is specifically here to prevent players from reading card values before placing bets. Ensure card accounts are permission-gated with `members: None` (no read access) until `reveal_and_resolve` lifts permissions.

---

## 8. Out of Scope (v1)

- Chat / social features
- Player profiles / leaderboards
- Multiple currencies or SPL tokens
- Mobile native app
- Admin dashboard
- Anti-bot / KYC measures
- Multi-language support
- Referral system
