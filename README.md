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
| `CRON_SECRET` | Secret for cron auth; generate with `openssl rand -hex 32` |

Copy from `web/.env.example` and fill in real values. For the lottery cron, set **`CRON_SECRET`**; Vercel will send it when invoking the cron route.

### 3. Deploy

Click **Deploy**. Vercel will build from `web` and deploy.

### 4. Lottery cron (optional)

The lottery draw keeper runs every 5 minutes via Vercel Cron. Config is in `web/vercel.json`:

- Path: `/api/cron/lottery-draw`
- Schedule: `*/5 * * * *` (every 5 minutes)

Cron runs only on **Production** and uses the same `CRON_SECRET` you set above. No extra env var is required if `CRON_SECRET` is set.

### 5. CLI deploy (alternative)

```bash
cd web
npx vercel
```

When prompted, set the root to the current directory (or link an existing project). Add env vars in the Vercel dashboard or with `vercel env add`.
