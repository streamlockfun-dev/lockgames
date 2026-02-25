# Lock Games — Mainnet Deployment Cost Estimate

Rough cost to deploy Lock Games from devnet to **Solana mainnet-beta**. Use this as a planning guide; actuals depend on SOL price and network congestion.

---

## 1. Solana program deployment (largest cost)

You have **4 Anchor programs**. Compiled sizes (from `anchor build`):

| Program     | Size (bytes) | ~Rent-exempt (SOL) |
|------------|--------------|---------------------|
| baccarat   | 461,768      | ~3.2 SOL            |
| in_between | 437,624      | ~3.0 SOL            |
| lottery    | 422,152      | ~2.9 SOL            |
| staking    | 330,224      | ~2.3 SOL            |
| **Total**  | **1,651,768**| **~11.5 SOL**       |

**Rent:** Solana requires rent-exempt SOL for each program account. Rule of thumb: **~6,960 lamports per byte** (one-time, no ongoing rent after that). So total program deployment is **~11.5 SOL** in rent alone.

**Transaction fees:** Deploy uses a few transactions (program deploy + optional upgrade authority). Allow **~0.05–0.2 SOL** extra for fees and priority if the network is busy.

**Total for programs:** **~12–14 SOL** (rent + fees and buffer).

---

## 2. $LOCK Token (Token-2022) mint

Creating the mint and any associated metadata is small: one or a few accounts, well under **0.1 SOL**. Often **~0.01–0.05 SOL**.

---

## 3. One-time setup / initialization

- **Staking program:** `initialize()` — creates config account (small, **&lt; 0.01 SOL**).
- **Lottery:** first `initialize_draw()` or similar — keeper pays per draw; first init is small (**&lt; 0.01 SOL**).
- **In-Between / Baccarat:** no heavy one-time deploy cost beyond program deploy.

Allow **~0.1 SOL** for all init/setup.

---

## 4. MagicBlock (Ephemeral Rollups + VRF)

From [MagicBlock pricing](https://docs.magicblock.gg/pages/overview/additional-information/pricing):

- **Deployment:** No separate "mainnet deployment" fee. You use mainnet ER/VRF when you point your app to mainnet.
- **Usage (mainnet):**
  - **Public nodes:** 0 SOL/tx; **0.0003 SOL per ER session** (at undelegation); **0.0001 SOL per commit** to Solana.
  - **Dedicated nodes:** 0.0000005 SOL/tx + same session/commit fees.
- **VRF:** Free when used inside Ephemeral Rollups.

So **going mainnet with MagicBlock does not add a fixed deploy cost** — only ongoing per-session/commit costs as users play.

---

## 5. Frontend + infra (no extra "mainnet deploy" cost)

- **Web (Next.js):** Same Vercel/Netlify (or other) hosting; no extra one-time cost for mainnet.
- **Supabase:** Same project; no extra one-time cost for mainnet.
- **RPC:** You may switch to a paid mainnet RPC (e.g. Helius, QuickNode, Triton). That's a **recurring** cost, not a one-time deploy cost.

---

## 6. Recommended SOL balance for deploy

| Item                    | SOL (approx) |
|-------------------------|--------------|
| 4 programs (rent)       | 11.5         |
| Deploy + init tx fees   | 0.2–0.5      |
| $LOCK mint + inits      | 0.1          |
| Buffer / priority       | 1–2          |
| **Total to have on hand** | **~13–15 SOL** |

---

## 7. USD estimate

SOL price is volatile (e.g. ~$80–$105 in Feb 2025). For **14 SOL**:

- At **$80**  → **~$1,120**
- At **$100** → **~$1,400**
- At **$150** → **~$2,100**

So a reasonable range is **about $1,100–2,100** for the one-time mainnet deployment, depending on SOL price and how much buffer you keep.

---

## 8. Checklist before mainnet deploy

1. **Wallet:** Use a dedicated mainnet deployer keypair (e.g. `~/.config/solana/deployer-mainnet.json`) with **at least 14–15 SOL**.
2. **Anchor:** Set `[provider] cluster = "Mainnet"` (or `mainnet-beta`) and the right wallet in `Anchor.toml`; add `[programs.mainnet]` with your chosen program IDs (or let Anchor create new ones).
3. **Env:** Update `NEXT_PUBLIC_CLUSTER=mainnet-beta`, mainnet RPC, and mainnet program IDs / $LOCK mint in `web/.env.local`.
4. **MagicBlock:** Confirm mainnet ER/VRF endpoints and any mainnet-specific config in your app.
5. **Supabase / cron:** Ensure credits, cron, and API keys are correct for production; no extra "mainnet" deploy cost.
6. **Faucet:** On mainnet you likely **disable or restrict** the $LOCK faucet (or remove it) so you don't hand out real tokens.

---

## 9. Ongoing (recurring) costs

- **RPC:** ~$0–$50+/month depending on usage and provider.
- **MagicBlock:** 0.0003 SOL per ER session + 0.0001 SOL per commit (paid from your or users' wallets depending on your flow).
- **Lottery cron:** Keeper keypair needs SOL to send each draw tx on mainnet (small per draw).
- **Vercel/hosting:** Free tier or paid plan as you already have.

---

**Summary:** One-time mainnet deploy is dominated by **program rent (~11.5 SOL)**. With fees and buffer, plan for **~13–15 SOL** (~**$1,100–2,100** at typical SOL prices). MagicBlock and frontend don't add a separate mainnet "deploy" fee; only usage-based costs after go-live.
