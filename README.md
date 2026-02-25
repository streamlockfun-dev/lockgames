# Lock Games — On-Chain Casino Powered by MagicBlock

**Three fully on-chain casino games on Solana, built with MagicBlock Ephemeral Rollups and Ephemeral VRF for real-time, verifiably fair gameplay.**

Live on Devnet | [GitHub](https://github.com/0xNike/lockgames)

---

## What is Lock Games?

Lock Games is a multiplayer on-chain casino with three games — **In-Between**, **Baccarat**, and **TOTO Lottery** — all deployed as Anchor programs on Solana devnet. Every card dealt, every lottery number drawn, and every bet resolved happens on-chain with provably fair randomness from MagicBlock's Ephemeral VRF.

The multiplayer card games (In-Between and Baccarat) run entirely on **MagicBlock Ephemeral Rollups** during active gameplay, giving players sub-second transaction speeds without leaving the Solana ecosystem. When a game ends, state is committed back to the base layer for permanent settlement.

Players stake **$LOCK** (a Token-2022 token) to earn credits, then use those credits across all three games. No SOL required to play — the faucet covers gas fees.

---

## How We Use MagicBlock

### Ephemeral Rollups (ER) — Real-Time Multiplayer

In-Between and Baccarat use ER delegation to move game state off the base layer for the duration of a session:

1. **Delegate** — The host delegates the Table + Round PDAs to an ER validator (US/EU/Asia regions). Both accounts are delegated atomically as a single unit of game state.
2. **Play** — All gameplay transactions (bets, deals, decisions) execute on the ER with ~50ms latency. The frontend subscribes to the ER WebSocket for real-time state updates.
3. **Undelegate** — When the game ends, state is committed back to the base layer. The settlement API reads final on-chain balances to credit/debit each player.

```
delegate_table → [gameplay on ER] → finish_game → undelegate_table → settle on base layer
```

Commit frequency is set to 30 seconds for periodic durability during gameplay.

### Ephemeral VRF — Verifiable Randomness

All three games use MagicBlock's `ephemeral_vrf_sdk` (v0.2.3) for tamper-proof randomness:

| Game | VRF Usage |
|------|-----------|
| **In-Between** | Deal 2 opening cards, then resolve the 3rd card — each from a separate VRF call |
| **Baccarat** | Initial deal (2 cards per player + 2 dealer), optional 3rd card per player, optional dealer 3rd card — up to 3+ VRF calls per round |
| **Lottery** | Draw 7 unique numbers (6 main + 1 bonus) from 1–49 via Fisher-Yates partial shuffle using the 32-byte VRF output |

**Dual queue architecture**: The frontend switches between the base-layer VRF queue (pre-delegation) and the ephemeral VRF queue (mid-game on ER), ensuring VRF works seamlessly in both contexts.

**Security**: Every VRF callback validates `#[account(address = VRF_PROGRAM_IDENTITY)]` on the signer — no external actor can invoke callbacks with fabricated randomness.

---

## Games

### In-Between
A multiplayer card game for up to 8 players. Two cards are dealt face-up via VRF. Players bet whether the third card falls strictly *between* them. Features include:
- **Pair mechanic** — When both cards are equal, predict if the 3rd card is higher or lower
- **Post penalty** — If the 3rd card matches either opening card, pay 2x bet into the pot
- **Shared pot** — Credits flow between players, creating real stakes

### Baccarat
Player-vs-house baccarat for up to 7 players with the full standard drawing tableau implemented in Rust on-chain. Multiple VRF calls per round handle the initial deal, optional player draws, and optional dealer draws. Naturals (8 or 9) auto-resolve.

### TOTO Lottery
Pick 6 numbers from 1–49. Draws happen every 5 minutes via an automated cron keeper. VRF generates 7 unique numbers using a Fisher-Yates partial shuffle. Seven prize tiers from jackpot (match all 6) down to match-2+bonus.

---

## $LOCK Token Economy

$LOCK is a Token-2022 token (9 decimals) that bridges on-chain value to in-game credits:

```
Faucet → Mint $LOCK → Stake (1-72 hours) → Earn Credits → Play Games → Settle
```

**Staking multiplier**: Lock for longer, earn more credits. 1 hour = 1.0x, 72 hours = 1.5x (linear scaling). The staking program locks $LOCK in a PDA vault and records the credited amount on-chain. A server-side API verifies the on-chain `UserStake` PDA before granting credits — no trust assumptions.

**Settlement**: After a game undelegates from ER, the settlement API reads the final `balances[]` array from the on-chain Table account and atomically adjusts each player's credit balance.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Next.js Frontend                      │
│  Lobby · In-Between · Baccarat · Lottery · Staking      │
├──────────┬────────────────────────────┬─────────────────┤
│ Solana   │   MagicBlock ER Validator  │   Supabase      │
│ Devnet   │   (gameplay transactions)  │   (credits DB)  │
├──────────┴────────────────────────────┴─────────────────┤
│              4 Anchor Programs (Rust)                    │
│  in_between · baccarat · lottery · staking              │
├─────────────────────────────────────────────────────────┤
│          MagicBlock Ephemeral VRF + ER SDK              │
└─────────────────────────────────────────────────────────┘
```

**Stack**: Anchor 0.32 · Next.js 16 (App Router) · TypeScript · Tailwind CSS · Supabase · Framer Motion

---

## Deployed Programs (Devnet)

| Program | Program ID |
|---------|------------|
| In-Between | `BUodsWCkQ5dvA9FJMcbMh1Ch5c5eZ6Utr23SoTei5o31` |
| Lottery | `8a7tMWTAapXf9J79tRvYXnzDHgR6pUQc8cXiQ3gRsMUz` |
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
    hooks/                      — Game state machines (useInBetween, useBaccarat, etc.)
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
| `CRON_SECRET` | Auth secret for lottery cron |
| `LOTTERY_CRON_PAYER_SECRET` | Keypair JSON for lottery draw transactions |

---

## How It All Fits Together

1. **Onboard**: Connect wallet → hit the faucet for free $LOCK → stake to earn credits
2. **Play**: Join a game table (In-Between / Baccarat) or buy lottery tickets with credits
3. **Game runs on ER**: Host delegates table state to MagicBlock ER. All gameplay is sub-second on the ER validator. VRF provides verifiable randomness for every card and draw.
4. **Settle**: Game ends → state undelegates back to Solana base layer → settlement API reads on-chain results → credits adjusted
5. **Cash out**: Unstake $LOCK after the lock period expires

---

Built by [@0xHao_](https://x.com/0xHao_) · Powered by [MagicBlock](https://magicblock.gg)
