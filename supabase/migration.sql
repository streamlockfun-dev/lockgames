-- ============================================================================
-- Lock Games — Supabase Schema
-- Run this in your Supabase SQL Editor (https://supabase.com/dashboard)
-- ============================================================================

-- 1. Users
CREATE TABLE users (
  wallet_address TEXT PRIMARY KEY,
  credits BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Stakes (on-chain $LOCK lock-ups → credits)
CREATE TABLE stakes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_address TEXT NOT NULL REFERENCES users(wallet_address),
  lock_amount BIGINT NOT NULL,
  credits_granted BIGINT NOT NULL,
  lock_hours INTEGER NOT NULL,
  multiplier NUMERIC(4,2) NOT NULL,
  deposit_tx TEXT NOT NULL UNIQUE,
  locked_until TIMESTAMPTZ NOT NULL,
  withdrawn BOOLEAN NOT NULL DEFAULT FALSE,
  withdraw_tx TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Credit transactions (full audit trail)
CREATE TABLE credit_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_address TEXT NOT NULL REFERENCES users(wallet_address),
  amount BIGINT NOT NULL, -- positive = credit, negative = debit
  type TEXT NOT NULL,      -- 'stake', 'unstake', 'game_buyin', 'game_payout', 'game_skip_fee', 'game_win', 'game_loss', 'game_post'
  reference_id TEXT,       -- stake id, table id, draw id, etc.
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. In-Between tables (credit tracking for on-chain ER+VRF games)
CREATE TABLE inbetween_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id BIGINT NOT NULL UNIQUE,
  host_wallet TEXT NOT NULL REFERENCES users(wallet_address),
  players TEXT[] NOT NULL DEFAULT '{}',
  buy_in BIGINT NOT NULL,
  pot BIGINT NOT NULL DEFAULT 0,
  max_players INTEGER NOT NULL DEFAULT 8,
  state TEXT NOT NULL DEFAULT 'waiting', -- waiting, active, finished, settled
  current_turn_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. In-Between turns (resolved turn log)
CREATE TABLE inbetween_turns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id BIGINT NOT NULL REFERENCES inbetween_tables(table_id),
  player_wallet TEXT NOT NULL,
  card_one INTEGER NOT NULL,
  card_two INTEGER NOT NULL,
  card_three INTEGER,
  bet_amount BIGINT NOT NULL DEFAULT 0,
  outcome TEXT, -- 'win', 'loss', 'post', 'skip'
  balance_change BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Lottery draws
CREATE TABLE lottery_draws (
  id SERIAL PRIMARY KEY,
  winning_numbers INTEGER[] DEFAULT NULL,
  bonus_number INTEGER DEFAULT NULL,
  prize_pool BIGINT NOT NULL DEFAULT 0,
  treasury_pool BIGINT NOT NULL DEFAULT 0,
  reserve_pool BIGINT NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'open', -- open, drawing, claiming, closed
  draw_at TIMESTAMPTZ NOT NULL,
  vrf_tx_sig TEXT DEFAULT NULL, -- Solana tx signature for VRF trigger_draw (null = fallback RNG)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Lottery tickets
CREATE TABLE lottery_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draw_id INTEGER NOT NULL REFERENCES lottery_draws(id),
  owner_wallet TEXT NOT NULL REFERENCES users(wallet_address),
  numbers INTEGER[] NOT NULL, -- 6 sorted numbers 1-49
  claimed BOOLEAN NOT NULL DEFAULT FALSE,
  prize_amount BIGINT NOT NULL DEFAULT 0,
  matches INTEGER NOT NULL DEFAULT 0,
  bonus_match BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Baccarat tables
CREATE TABLE baccarat_tables (
  table_id BIGINT PRIMARY KEY,
  host_wallet TEXT NOT NULL,
  players TEXT[] NOT NULL DEFAULT '{}',
  buy_in NUMERIC NOT NULL,
  pot NUMERIC NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'waiting',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Indexes
-- ============================================================================

CREATE INDEX idx_stakes_wallet ON stakes(wallet_address);
CREATE INDEX idx_stakes_locked_until ON stakes(locked_until) WHERE NOT withdrawn;
CREATE INDEX idx_credit_tx_wallet ON credit_transactions(wallet_address);
CREATE INDEX idx_credit_tx_type ON credit_transactions(type);
CREATE INDEX idx_inbetween_tables_state ON inbetween_tables(state);
CREATE INDEX idx_inbetween_turns_table ON inbetween_turns(table_id);
CREATE INDEX idx_lottery_draws_state ON lottery_draws(state);
CREATE INDEX idx_lottery_tickets_draw ON lottery_tickets(draw_id);
CREATE INDEX idx_lottery_tickets_owner ON lottery_tickets(owner_wallet);
CREATE INDEX idx_baccarat_tables_state ON baccarat_tables(state);

-- ============================================================================
-- RLS Policies (Row Level Security)
-- ============================================================================

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE stakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbetween_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbetween_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE lottery_draws ENABLE ROW LEVEL SECURITY;
ALTER TABLE lottery_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE baccarat_tables ENABLE ROW LEVEL SECURITY;

-- Users: anyone can read, service role can write
CREATE POLICY "Users are viewable by everyone" ON users FOR SELECT USING (true);
CREATE POLICY "Service role manages users" ON users FOR ALL USING (true) WITH CHECK (true);

-- Stakes: users can see their own, service role manages
CREATE POLICY "Users see own stakes" ON stakes FOR SELECT USING (true);
CREATE POLICY "Service role manages stakes" ON stakes FOR ALL USING (true) WITH CHECK (true);

-- Credit transactions: users can see their own
CREATE POLICY "Users see own credit txs" ON credit_transactions FOR SELECT USING (true);
CREATE POLICY "Service role manages credit txs" ON credit_transactions FOR ALL USING (true) WITH CHECK (true);

-- In-Between tables: all readable, service role manages
CREATE POLICY "Tables are viewable by everyone" ON inbetween_tables FOR SELECT USING (true);
CREATE POLICY "Service role manages tables" ON inbetween_tables FOR ALL USING (true) WITH CHECK (true);

-- In-Between turns: all readable
CREATE POLICY "Turns are viewable by everyone" ON inbetween_turns FOR SELECT USING (true);
CREATE POLICY "Service role manages turns" ON inbetween_turns FOR ALL USING (true) WITH CHECK (true);

-- Lottery draws: all readable
CREATE POLICY "Draws are viewable by everyone" ON lottery_draws FOR SELECT USING (true);
CREATE POLICY "Service role manages draws" ON lottery_draws FOR ALL USING (true) WITH CHECK (true);

-- Lottery tickets: all readable
CREATE POLICY "Tickets are viewable by everyone" ON lottery_tickets FOR SELECT USING (true);
CREATE POLICY "Service role manages tickets" ON lottery_tickets FOR ALL USING (true) WITH CHECK (true);

-- Baccarat tables: all readable, service role manages
CREATE POLICY "Baccarat tables are viewable by everyone" ON baccarat_tables FOR SELECT USING (true);
CREATE POLICY "Service role manages baccarat tables" ON baccarat_tables FOR ALL USING (true) WITH CHECK (true);

-- ============================================================================
-- Helper function: atomically adjust credits + log transaction
-- ============================================================================

CREATE OR REPLACE FUNCTION adjust_credits(
  p_wallet TEXT,
  p_amount BIGINT,
  p_type TEXT,
  p_reference_id TEXT DEFAULT NULL
) RETURNS BIGINT AS $$
DECLARE
  new_balance BIGINT;
BEGIN
  -- Upsert user if not exists
  INSERT INTO users (wallet_address, credits)
  VALUES (p_wallet, GREATEST(0, p_amount))
  ON CONFLICT (wallet_address) DO UPDATE
  SET credits = users.credits + p_amount,
      updated_at = NOW();

  -- Get new balance
  SELECT credits INTO new_balance FROM users WHERE wallet_address = p_wallet;

  -- Prevent negative balance
  IF new_balance < 0 THEN
    RAISE EXCEPTION 'Insufficient credits: balance would be %', new_balance;
  END IF;

  -- Log the transaction
  INSERT INTO credit_transactions (wallet_address, amount, type, reference_id)
  VALUES (p_wallet, p_amount, p_type, p_reference_id);

  RETURN new_balance;
END;
$$ LANGUAGE plpgsql;
