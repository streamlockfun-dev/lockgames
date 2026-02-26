# Lock Games — Stake Your Conviction. Play On-Chain.

**A conviction-locked gaming layer on Solana — three provably fair on-chain games powered by MagicBlock Ephemeral Rollups and Ephemeral VRF. Diamond hands aren't just a meme here. They're the key to the game.**

Live on Devnet | [GitHub](https://github.com/0xNike/Lockgames-Hackathon) | Built by [@0xHao_](https://x.com/0xHao_)

---

## The Idea

Most on-chain games treat tokens as chips — in one moment, out the next. Lock Games flips that. **Your conviction is your buy-in.**

Stake $LOCK, prove you're not going to paper-hand it, and earn credits to play. The longer you lock, the more credits you earn. Then take those credits into three provably fair games where every card dealt and every lottery number drawn is verified on-chain.

This isn't just a gaming platform. It's a proof-of-concept for a new primitive: **staking as a right to participate**. The same philosophy underpins [Streamlock](https://streamlock.fun) — a Solana token launchpad that uses price-gated vesting streams to reward diamond hands and punish short-term speculation. Lock Games is what that conviction economy looks like when you apply it to gaming.

---

## Games

### In-Between
Up to 8 players. Two cards are dealt face-up via VRF — bet whether the third card falls strictly *between* them. Features a pair mechanic (predict higher/lower when cards match), a post penalty (pay 2x into the pot if the third card matches either opener), and a shared pot that creates genuine stakes between players.

### Baccarat
Player-vs-house baccarat for up to 7 players with the full standard drawing tableau implemented in Rust on-chain. Multiple VRF calls per round handle the initial deal, optional player draws, and optional dealer draws. Naturals auto-resolve. Uses PER (Private Ephemeral Rollups) to keep cards encrypted inside a TEE until reveal — preventing players from front-running bets by peeking at hands.

### TOTO Lottery
Pick 6 numbers from 1–49. Draws run every 5 minutes via an automated cron keeper. On-chain VRF generates 7 unique winning numbers. Seven prize tiers from jackpot (match all 6) down to match-3. Unawarded pool rolls over — no value escapes the system.

---

## How MagicBlock Powers It

### Ephemeral Rollups — Real-Time Multiplayer Without Leaving Solana

In-Between and Baccarat use MagicBlock Ephemeral Rollups (ER) to move game state off the base layer for the duration of a session — giving players sub-second transaction speeds while keeping every action verifiable on Solana.

```
delegate_table → [gameplay on ER ~50ms] → finish_game → undelegate → settle on base layer
```

1. **Delegate** — The host delegates the Table + Round PDAs to an ER validator (US/EU/Asia). Both accounts are delegated atomically.
2. **Play** — All gameplay transactions execute on the ER. The frontend subscribes to the ER WebSocket for real-time state updates. Commit frequency: 30 seconds for periodic durability.
3. **Undelegate** — When the game ends, state commits back to the base layer. The settlement API reads final on-chain balances and adjusts each player's credits.

### Ephemeral VRF — Verifiable Randomness for Every Deal and Draw

All three games use MagicBlock's `ephemeral_vrf_sdk` (v0.2.3). No trusted randomness, no server-side manipulation — every card and lottery number is cryptographically provable.

| Game | VRF Usage |
|------|-----------|
| **In-Between** | 2 opening cards + 1 resolution card — separate VRF call each |
| **Baccarat** | Initial deal (2 cards per side), optional 3rd card draws — up to 3+ VRF calls per round |
| **Lottery** | 7 unique numbers (6 main + 1 bonus) from 1–49 via `trigger_draw`. Each draw's VRF tx signature is stored and shown as a verification badge in the UI. Fallback to server-side `crypto.getRandomValues()` rejection sampling if VRF is unavailable. |

**Dual queue architecture**: The frontend switches between the base-layer VRF queue (pre-delegation) and the ephemeral VRF queue (mid-game on ER) so randomness works seamlessly in both contexts.

**Security**: Every VRF callback validates `#[account(address = VRF_PROGRAM_IDENTITY)]` on the signer — no external actor can invoke callbacks with fabricated randomness.

---

## Conviction Staking — The Credit Economy

$LOCK is a Token-2022 token (9 decimals). Stake it to earn credits. Use credits to play. No SOL required — the faucet covers gas fees.

```
Faucet → Mint $LOCK → Stake (1–72 hours) → Earn Credits → Play → Settle → Unstake
```

**Staking multiplier**: Lock longer, earn more credits. 1 hour = 1.0x, 72 hours = 1.5x (linear). The staking program locks $LOCK in a PDA vault and records the credited amount on-chain. A server-side API verifies the `UserStake` PDA before granting credits — no trust assumptions.

**Settlement**: After a game undelegates, the settlement API reads the final `balances[]` array from the on-chain Table account and atomically adjusts each player's credit balance.

This staking model is the core primitive being explored here. The same mechanism — time-locked conviction unlocking rights within an ecosystem — is the foundation of what [Streamlock](https://streamlock.fun) is building at the launchpad level. Lock Games is the gaming expression of that idea.

---

## Social Layer — Powered by Tapestry

All player identity and community features run on [Tapestry](https://usetapestry.dev)'s SocialFi API — no custom backend required.

- **Profiles** — Every wallet gets a Tapestry profile (`lockgames` namespace) with username and bio, displayed across game comments, lobby chat, and leaderboards.
- **Game Comments & Likes** — Each game page has a Tapestry content node. Players can post comments (rate-limited: 3/hour) and like game pages or individual comments.
- **Lobby Chat** — Real-time lobby chat backed by Tapestry comments, polling every 5 seconds with auto-scroll.

All Tapestry calls are proxied through Next.js API routes to keep the API key server-side:

| Route | Feature |
|-------|---------|
| `/api/tapestry/profile` | Profile find/create/update |
| `/api/tapestry/content` | Content node findOrCreate (in-memory cache) |
| `/api/tapestry/comments` | Comment CRUD (rate-limited) |
| `/api/tapestry/likes` | Like/unlike on nodes and comments |

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                      Next.js Frontend                        │
│  Lobby · In-Between · Baccarat · Lottery · Staking           │
├──────────┬──────────────────────┬───────────┬────────────────┤
│ Solana   │  MagicBlock ER       │ Supabase  │  Tapestry      │
│ Devnet   │  (gameplay txns)     │ (credits) │  (social)      │
├──────────┴──────────────────────┴───────────┴────────────────┤
│                 4 Anchor Programs (Rust)                      │
│  in_between · baccarat · lottery · staking                   │
├──────────────────────────────────────────────────────────────┤
│            MagicBlock Ephemeral VRF + ER SDK                 │
└──────────────────────────────────────────────────────────────┘
```

**Stack**: Anchor 0.32 · Next.js 16 (App Router) · TypeScript · Tailwind CSS · Supabase · Tapestry · Framer Motion

---

## Deployed Programs (Devnet)

| Program | Program ID |
|---------|------------|
| In-Between | `BUodsWCkQ5dvA9FJMcbMh1Ch5c5eZ6Utr23SoTei5o31` |
| Lottery | `EGcSm7UMv723722XWjQNekyqnBkzSAfwnKCMmnib7zvH` |
| Baccarat | `AFmWzwWCUKECKbA8cc8U51RwetfLkZNhE5tPjJJGLsBG` |
| Staking | `YZshQ49EcyisAsGJ5hWpqSW6q62LzvyybTrwcMN5WcC` |

**$LOCK Mint**: `BptTqa3ZkwVFjDZV1xkcu5SFR1W9fRZfxiBgUz93fNa7` (Token-2022)

---

## Project Structure

```
programs/
  in_between/    — Multiplayer card game (ER + VRF)
  baccarat/      — Player-vs-house baccarat (ER + VRF)
  lottery/       — TOTO-style lottery (VRF)
  staking/       — $LOCK mint, stake, unstake

web/
  src/
    app/
      page.tsx                  — Game lobby
      staking/                  — Staking UI
      games/in-between/         — In-Between game
      games/baccarat/           — Baccarat game
      games/lottery/            — Lottery game
      api/credits/              — Credit balance, stake, settle APIs
      api/faucet/               — Gasless $LOCK faucet
      api/cron/                 — Lottery draw keeper
      api/tapestry/             — Tapestry proxy (profile, comments, likes, content)
    components/shared/          — GameComments, LobbyChat (Tapestry-backed)
    hooks/                      — Game state machines (useInBetween, useBaccarat, useProfile, etc.)
    idl/                        — IDL JSON + Borsh parsers
    constants/                  — Program IDs, ER endpoints, VRF queues
```

---

## Getting Started

### Prerequisites
- Rust + Anchor CLI 0.32
- Node.js 18+ / pnpm
- Solana CLI (configured for devnet)

### Build Programs
```bash
anchor build
anchor deploy --provider.cluster devnet
```

### Run Frontend
```bash
cd web
pnpm install
cp .env.example .env.local   # fill in values
pnpm dev
```

### Environment Variables

| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_RPC_ENDPOINT` | Solana RPC URL |
| `NEXT_PUBLIC_CLUSTER` | `devnet` |
| `NEXT_PUBLIC_ER_REGION` | MagicBlock region: `us`, `eu`, or `asia` |
| `NEXT_PUBLIC_IN_BETWEEN_PROGRAM_ID` | In-Between program ID |
| `NEXT_PUBLIC_LOTTERY_PROGRAM_ID` | Lottery program ID |
| `NEXT_PUBLIC_BACCARAT_PROGRAM_ID` | Baccarat program ID |
| `TAPESTRY_API_KEY` | Tapestry SocialFi API key |
| `CRON_SECRET` | Auth secret for lottery cron |
| `LOTTERY_CRON_PAYER_SECRET` | Keypair JSON for lottery draw transactions |

---

## How It All Fits Together

1. **Onboard** — Connect wallet → create a Tapestry profile → hit the faucet for free $LOCK → stake to earn credits
2. **Socialize** — Chat in the lobby, comment on game pages, like posts — all stored on Tapestry
3. **Play** — Join a game table (In-Between / Baccarat) or buy lottery tickets with credits
4. **Game runs on ER** — Host delegates table state to MagicBlock ER. All gameplay is sub-second. VRF provides verifiable randomness for every card and draw.
5. **Settle** — Game ends → state undelegates back to Solana base layer → settlement API reads on-chain results → credits adjusted
6. **Cash out** — Unstake $LOCK after the lock period expires

---

Built by [@0xHao_](https://x.com/0xHao_) · Powered by [MagicBlock](https://magicblock.gg) · Social by [Tapestry](https://usetapestry.dev)