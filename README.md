# lockgames

## Deploying to Vercel

The app is a Next.js app in the `web` folder. Deploy as follows.

### 1. Connect the repo

1. Go to [vercel.com](https://vercel.com) and sign in.
2. **Add New** → **Project** and import your Git repository.
3. Set **Root Directory** to `web` (click **Edit** next to the root, then enter `web`).
4. Leave **Framework Preset** as Next.js and **Build Command** as `next build` (defaults).

### 2. Environment variables

In the project’s **Settings → Environment Variables**, add (for **Production** and optionally Preview):

| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_RPC_ENDPOINT` | Solana RPC URL (e.g. `https://api.devnet.solana.com` or Helius/QuickNode mainnet) |
| `NEXT_PUBLIC_CLUSTER` | `devnet` or `mainnet-beta` |
| `NEXT_PUBLIC_ER_REGION` | MagicBlock region: `us`, `eu`, or `asia` |
| `NEXT_PUBLIC_IN_BETWEEN_PROGRAM_ID` | (Optional) In-Between program ID after deployment |
| `NEXT_PUBLIC_LOTTERY_PROGRAM_ID` | (Optional) Lottery program ID after deployment |
| `NEXT_PUBLIC_BACCARAT_PROGRAM_ID` | (Optional) Baccarat program ID after deployment |
| `CRON_SECRET` | Secret for cron auth (used by cron-job.org); generate with `openssl rand -hex 32` |
| `LOTTERY_CRON_PAYER_SECRET` | (For lottery cron) Keypair JSON array that pays for `trigger_draw`; must hold some SOL |

Copy from `web/.env.example` and fill in real values.

### 3. Deploy

Click **Deploy**. Vercel will build from `web` and deploy.

### 4. Lottery draw cron (optional) — cron-job.org

The lottery draw keeper calls your API every 5 minutes so that when draw time has passed, the current draw is triggered and the next draw is initialized. Use [cron-job.org](https://cron-job.org/en/) (free, no Vercel Pro required):

1. Sign up at [cron-job.org](https://cron-job.org/en/).
2. Create a new cron job:
   - **Title:** e.g. `Lottery draw keeper`
   - **URL:** `https://<your-vercel-domain>/api/cron/lottery-draw` (your Production URL + `/api/cron/lottery-draw`)
   - **Request Method:** `POST`
   - **Request Headers:** add one header:
     - **Name:** `Authorization`  
     - **Value:** `Bearer <your-CRON_SECRET>`
   - **Schedule:** every 5 minutes (e.g. “Every 5 minutes” or custom `*/5 * * * *` if supported).
3. Save and enable the job. Optionally use “Test run” to verify the request (you should get 200 with `"status":"triggered"` or `"status":"too_early"` / `"no_draw"`).

Required on Vercel for the cron to succeed: `CRON_SECRET` and `LOTTERY_CRON_PAYER_SECRET` (keypair that pays for the Solana transaction). The route uses `CRON_SECRET` or `LOTTERY_DRAW_CRON_SECRET` for the `Authorization: Bearer` check.

### 5. CLI deploy (alternative)

```bash
cd web
npx vercel
```

When prompted, set the root to the current directory (or link an existing project). Add env vars in the Vercel dashboard or with `vercel env add`.
