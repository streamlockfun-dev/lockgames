/** Supabase types for Lock Games schema (matches supabase gen types format) */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      users: {
        Row: {
          wallet_address: string;
          credits: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          wallet_address: string;
          credits?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          wallet_address?: string;
          credits?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      stakes: {
        Row: {
          id: string;
          wallet_address: string;
          lock_amount: number;
          credits_granted: number;
          lock_hours: number;
          multiplier: number;
          deposit_tx: string;
          locked_until: string;
          withdrawn: boolean;
          withdraw_tx: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          wallet_address: string;
          lock_amount: number;
          credits_granted: number;
          lock_hours: number;
          multiplier: number;
          deposit_tx: string;
          locked_until: string;
          withdrawn?: boolean;
          withdraw_tx?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          wallet_address?: string;
          lock_amount?: number;
          credits_granted?: number;
          lock_hours?: number;
          multiplier?: number;
          deposit_tx?: string;
          locked_until?: string;
          withdrawn?: boolean;
          withdraw_tx?: string | null;
        };
        Relationships: [];
      };
      credit_transactions: {
        Row: {
          id: string;
          wallet_address: string;
          amount: number;
          type: string;
          reference_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          wallet_address: string;
          amount: number;
          type: string;
          reference_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          wallet_address?: string;
          amount?: number;
          type?: string;
          reference_id?: string | null;
        };
        Relationships: [];
      };
      inbetween_tables: {
        Row: {
          id: string;
          table_id: number;
          host_wallet: string;
          players: string[];
          buy_in: number;
          pot: number;
          max_players: number;
          state: string;
          current_turn_index: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          table_id: number;
          host_wallet: string;
          players?: string[];
          buy_in: number;
          pot?: number;
          max_players?: number;
          state?: string;
          current_turn_index?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          table_id?: number;
          host_wallet?: string;
          players?: string[];
          buy_in?: number;
          pot?: number;
          max_players?: number;
          state?: string;
          current_turn_index?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      inbetween_turns: {
        Row: {
          id: string;
          table_id: number;
          player_wallet: string;
          card_one: number;
          card_two: number;
          card_three: number | null;
          bet_amount: number;
          outcome: string | null;
          balance_change: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          table_id: number;
          player_wallet: string;
          card_one: number;
          card_two: number;
          card_three?: number | null;
          bet_amount?: number;
          outcome?: string | null;
          balance_change?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          table_id?: number;
          player_wallet?: string;
          card_one?: number;
          card_two?: number;
          card_three?: number | null;
          bet_amount?: number;
          outcome?: string | null;
          balance_change?: number;
        };
        Relationships: [];
      };
      baccarat_tables: {
        Row: {
          table_id: number;
          host_wallet: string;
          players: string[];
          buy_in: number;
          pot: number;
          state: string;
          created_at: string;
        };
        Insert: {
          table_id: number;
          host_wallet: string;
          players?: string[];
          buy_in: number;
          pot?: number;
          state?: string;
          created_at?: string;
        };
        Update: {
          table_id?: number;
          host_wallet?: string;
          players?: string[];
          buy_in?: number;
          pot?: number;
          state?: string;
        };
        Relationships: [];
      };
      lottery_draws: {
        Row: {
          id: number;
          winning_numbers: number[] | null;
          bonus_number: number | null;
          prize_pool: number;
          treasury_pool: number;
          reserve_pool: number;
          state: string;
          draw_at: string;
          created_at: string;
        };
        Insert: {
          id?: number;
          winning_numbers?: number[] | null;
          bonus_number?: number | null;
          prize_pool?: number;
          treasury_pool?: number;
          reserve_pool?: number;
          state?: string;
          draw_at: string;
          created_at?: string;
        };
        Update: {
          id?: number;
          winning_numbers?: number[] | null;
          bonus_number?: number | null;
          prize_pool?: number;
          treasury_pool?: number;
          reserve_pool?: number;
          state?: string;
          draw_at?: string;
        };
        Relationships: [];
      };
      lottery_tickets: {
        Row: {
          id: string;
          draw_id: number;
          owner_wallet: string;
          numbers: number[];
          claimed: boolean;
          prize_amount: number;
          matches: number;
          bonus_match: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          draw_id: number;
          owner_wallet: string;
          numbers: number[];
          claimed?: boolean;
          prize_amount?: number;
          matches?: number;
          bonus_match?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          draw_id?: number;
          owner_wallet?: string;
          numbers?: number[];
          claimed?: boolean;
          prize_amount?: number;
          matches?: number;
          bonus_match?: boolean;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      adjust_credits: {
        Args: {
          p_wallet: string;
          p_amount: number;
          p_type: string;
          p_reference_id?: string | null;
        };
        Returns: number;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

// ---------------------------------------------------------------------------
// Enum types (application-level, not in DB schema)
// ---------------------------------------------------------------------------

export type CreditTxType =
  | "stake"
  | "unstake"
  | "game_buyin"
  | "game_payout"
  | "game_skip_fee"
  | "game_win"
  | "game_loss"
  | "game_post"
  | "lottery_ticket"
  | "lottery_prize";

export type InBetweenTableState = "waiting" | "active" | "finished" | "settled";

export type InBetweenOutcome = "win" | "loss" | "post" | "skip";

export type LotteryDrawState = "open" | "drawing" | "claiming" | "closed";

// ---------------------------------------------------------------------------
// Convenience row types
// ---------------------------------------------------------------------------

export type User = Database["public"]["Tables"]["users"]["Row"];
export type Stake = Database["public"]["Tables"]["stakes"]["Row"];
export type CreditTransaction = Database["public"]["Tables"]["credit_transactions"]["Row"];
export type InBetweenTable = Database["public"]["Tables"]["inbetween_tables"]["Row"];
export type InBetweenTurn = Database["public"]["Tables"]["inbetween_turns"]["Row"];
export type BaccaratTable = Database["public"]["Tables"]["baccarat_tables"]["Row"];
export type LotteryDraw = Database["public"]["Tables"]["lottery_draws"]["Row"];
export type LotteryTicket = Database["public"]["Tables"]["lottery_tickets"]["Row"];
