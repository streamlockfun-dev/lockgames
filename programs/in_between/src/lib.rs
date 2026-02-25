#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{
    create_request_randomness_ix, RequestRandomnessParams,
};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

// Ephemeral Rollups SDK — delegation + commit/undelegate
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::commit_and_undelegate_accounts;

declare_id!("BUodsWCkQ5dvA9FJMcbMh1Ch5c5eZ6Utr23SoTei5o31");

const MAX_PLAYERS: usize = 8;
const SKIP_FEE: u64 = 100_000_000; // 0.1 credits (base units)
const TABLE_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 4 + (32 * MAX_PLAYERS) // players vec
    + 8   // buy_in_amount
    + 8   // pot
    + 1   // current_turn_index
    + 1   // state
    + 1   // max_players
    + 1   // bump
    + 4   // turn_count
    + 4 + (8 * MAX_PLAYERS)  // balances: Vec<i64>
    + 4 + (1 * MAX_PLAYERS); // settled: Vec<bool>

const TURN_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 32  // player
    + 1   // card_one
    + 1   // card_two
    + 1 + 1 // Option<u8> card_three
    + 8   // bet_amount
    + 1   // state
    + 1   // bump
    + 1 + 1; // Option<u8> pair_direction (1=up, 2=down, None/0=N/A)

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[ephemeral]
#[program]
pub mod in_between {
    use super::*;

    /// Create a new table. Buy-in credits are handled off-chain (Supabase).
    pub fn create_table(
        ctx: Context<CreateTableCtx>,
        table_id: u64,
        buy_in_amount: u64,
        max_players: u8,
    ) -> Result<()> {
        require!(max_players >= 1 && max_players <= MAX_PLAYERS as u8, InBetweenError::InvalidMaxPlayers);
        require!(buy_in_amount > 0, InBetweenError::InvalidBuyIn);

        let table = &mut ctx.accounts.table;
        table.table_id = table_id;
        table.players = vec![ctx.accounts.payer.key()];
        table.buy_in_amount = buy_in_amount;
        table.pot = buy_in_amount;
        table.current_turn_index = 0;
        table.state = TableState::WaitingForPlayers;
        table.max_players = max_players;
        table.bump = ctx.bumps.table;
        table.turn_count = 0;
        table.balances = vec![0i64];
        table.settled = vec![false];

        msg!("Table {} created by {}", table_id, ctx.accounts.payer.key());
        Ok(())
    }

    /// Join an existing table. Buy-in credits are handled off-chain (Supabase).
    pub fn join_table(ctx: Context<JoinTableCtx>, _table_id: u64) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(
            table.state == TableState::WaitingForPlayers,
            InBetweenError::TableNotWaiting
        );
        require!(
            (table.players.len() as u8) < table.max_players,
            InBetweenError::TableFull
        );

        let player = ctx.accounts.payer.key();
        require!(
            !table.players.contains(&player),
            InBetweenError::AlreadyJoined
        );

        table.players.push(player);
        table.pot = table.pot.checked_add(table.buy_in_amount).unwrap();
        table.balances.push(0i64);
        table.settled.push(false);

        msg!("Player {} joined table {}", player, table.table_id);
        Ok(())
    }

    pub fn start_game(ctx: Context<StartGameCtx>, _table_id: u64) -> Result<()> {
        require!(
            ctx.accounts.table.state == TableState::WaitingForPlayers,
            InBetweenError::TableNotWaiting
        );
        require!(
            ctx.accounts.payer.key() == ctx.accounts.table.players[0],
            InBetweenError::NotHost
        );
        require!(ctx.accounts.table.players.len() >= 1, InBetweenError::NotEnoughPlayers);

        let tbl_id = ctx.accounts.table.table_id;
        let first_player = ctx.accounts.table.players[0];
        let turn_key = ctx.accounts.turn.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        ctx.accounts.table.state = TableState::Active;
        ctx.accounts.table.current_turn_index = 0;

        let turn = &mut ctx.accounts.turn;
        turn.table_id = tbl_id;
        turn.player = first_player;
        turn.card_one = 0;
        turn.card_two = 0;
        turn.card_three = None;
        turn.bet_amount = 0;
        turn.state = TurnState::WaitingForCards;
        turn.bump = ctx.bumps.turn;
        turn.pair_direction = None;

        let seed = vrf_seed(tbl_id, 0, 0);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::CallbackDealCards::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: turn_key,
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Game started on table {}", tbl_id);
        Ok(())
    }

    /// Delegate table + turn PDAs to the Ephemeral Rollup validator.
    pub fn delegate_table(ctx: Context<DelegateTableCtx>, table_id: u64) -> Result<()> {
        let table_id_bytes = table_id.to_le_bytes();

        ctx.accounts.delegate_table(
            &ctx.accounts.payer,
            &[b"table", &table_id_bytes],
            DelegateConfig {
                commit_frequency_ms: 30_000,
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
            },
        )?;

        ctx.accounts.delegate_turn(
            &ctx.accounts.payer,
            &[b"turn", &table_id_bytes],
            DelegateConfig {
                commit_frequency_ms: 30_000,
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
            },
        )?;

        msg!("Table {} delegated to ER", table_id);
        Ok(())
    }

    /// Undelegate table + turn PDAs back to the base layer.
    pub fn undelegate_table(ctx: Context<UndelegateTableCtx>, _table_id: u64) -> Result<()> {
        ctx.accounts.table.exit(&crate::ID)?;
        ctx.accounts.turn.exit(&crate::ID)?;

        commit_and_undelegate_accounts(
            &ctx.accounts.payer.to_account_info(),
            vec![
                &ctx.accounts.table.to_account_info(),
                &ctx.accounts.turn.to_account_info(),
            ],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
        )?;

        msg!("Table {} undelegated from ER", ctx.accounts.table.table_id);
        Ok(())
    }

    pub fn callback_deal_cards(
        ctx: Context<CallbackDealCardsCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let turn = &mut ctx.accounts.turn;
        turn.card_one = (randomness[0] % 13) + 1;
        turn.card_two = (randomness[16] % 13) + 1;
        turn.state = TurnState::CardsDealt;

        msg!(
            "Cards dealt: {} and {} for table {}",
            turn.card_one,
            turn.card_two,
            turn.table_id
        );
        Ok(())
    }

    /// Place a bet — runs on ER (balance tracking only).
    /// pair_direction: 0 = N/A (non-pair or skip), 1 = up, 2 = down (required when cards are a pair).
    pub fn place_bet(ctx: Context<PlaceBetCtx>, _table_id: u64, bet_amount: u64, pair_direction: u8) -> Result<()> {
        require!(ctx.accounts.table.state == TableState::Active, InBetweenError::GameNotActive);
        require!(ctx.accounts.turn.state == TurnState::CardsDealt, InBetweenError::TurnNotReady);
        require!(
            ctx.accounts.payer.key() == ctx.accounts.table.players[ctx.accounts.table.current_turn_index as usize],
            InBetweenError::NotYourTurn
        );
        require!(bet_amount > 0, InBetweenError::InvalidBetAmount);
        require!(bet_amount <= ctx.accounts.table.pot, InBetweenError::BetExceedsPot);

        let tbl_id = ctx.accounts.table.table_id;
        let turn_key = ctx.accounts.turn.key();
        let table_key = ctx.accounts.table.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        ctx.accounts.table.turn_count = ctx.accounts.table.turn_count.checked_add(1).unwrap();
        let turn_count = ctx.accounts.table.turn_count;

        ctx.accounts.turn.bet_amount = bet_amount;
        ctx.accounts.turn.state = TurnState::BetPlaced;
        ctx.accounts.turn.pair_direction = if pair_direction == 0 { None } else { Some(pair_direction) };

        let seed = vrf_seed(tbl_id, turn_count, 1);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::CallbackResolveTurn::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: turn_key,
                    is_signer: false,
                    is_writable: true,
                },
                SerializableAccountMeta {
                    pubkey: table_key,
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Bet placed: {} on table {}", bet_amount, tbl_id);
        Ok(())
    }

    /// VRF callback — resolves the turn using balance tracking.
    pub fn callback_resolve_turn(
        ctx: Context<CallbackResolveTurnCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let turn = &mut ctx.accounts.turn;
        let table = &mut ctx.accounts.table;

        let card_three = (randomness[0] % 13) + 1;
        turn.card_three = Some(card_three);
        turn.state = TurnState::Resolved;

        let c1 = turn.card_one;
        let c2 = turn.card_two;
        let bet = turn.bet_amount;
        let pair_dir = turn.pair_direction;

        let (low, high) = if c1 < c2 { (c1, c2) } else { (c2, c1) };
        let is_pair = c1 == c2;
        let is_between = card_three > low && card_three < high;
        let is_post = card_three == c1 || card_three == c2;

        let player_idx = table
            .players
            .iter()
            .position(|p| *p == turn.player)
            .unwrap();

        let pair_win = is_pair && !is_post && match pair_dir {
            Some(1) => card_three > c1, // up
            Some(2) => card_three < c1, // down
            _ => false,
        };

        if is_between || pair_win {
            table.balances[player_idx] = table.balances[player_idx]
                .checked_add(bet as i64)
                .unwrap();
            table.pot = table.pot.checked_sub(bet).unwrap();
            msg!("WIN! Card {} is between {} and {} (pair_win={})", card_three, c1, c2, pair_win);
        } else if is_post {
            table.balances[player_idx] = table.balances[player_idx]
                .checked_sub((bet as i64).checked_mul(2).unwrap())
                .unwrap();
            table.pot = table.pot.checked_add(bet.checked_mul(2).unwrap()).unwrap();
            msg!("POST! Card {} hits a post ({}, {})", card_three, c1, c2);
        } else {
            table.balances[player_idx] = table.balances[player_idx]
                .checked_sub(bet as i64)
                .unwrap();
            table.pot = table.pot.checked_add(bet).unwrap();
            msg!("LOSS. Card {} is outside {} and {}", card_three, c1, c2);
        }

        let num_players = table.players.len() as u8;
        table.current_turn_index = (table.current_turn_index + 1) % num_players;

        if table.pot == 0 {
            table.state = TableState::Finished;
            msg!("Game finished! Pot is empty.");
        }

        Ok(())
    }

    pub fn deal_next(ctx: Context<DealNextCtx>, _table_id: u64) -> Result<()> {
        require!(ctx.accounts.table.state == TableState::Active, InBetweenError::GameNotActive);
        require!(ctx.accounts.turn.state == TurnState::Resolved, InBetweenError::TurnNotResolved);

        let tbl_id = ctx.accounts.table.table_id;
        let cur_idx = ctx.accounts.table.current_turn_index;
        let next_player = ctx.accounts.table.players[cur_idx as usize];
        let turn_key = ctx.accounts.turn.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        ctx.accounts.table.turn_count = ctx.accounts.table.turn_count.checked_add(1).unwrap();
        let turn_count = ctx.accounts.table.turn_count;

        let turn = &mut ctx.accounts.turn;
        turn.player = next_player;
        turn.card_one = 0;
        turn.card_two = 0;
        turn.card_three = None;
        turn.bet_amount = 0;
        turn.state = TurnState::WaitingForCards;
        turn.pair_direction = None;

        let seed = vrf_seed(tbl_id, turn_count, 0);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::CallbackDealCards::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: turn_key,
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Dealing next hand on table {}", tbl_id);
        Ok(())
    }

    /// Skip turn — runs on ER (balance tracking).
    pub fn skip_turn(ctx: Context<SkipTurnCtx>, _table_id: u64) -> Result<()> {
        require!(ctx.accounts.table.state == TableState::Active, InBetweenError::GameNotActive);
        require!(
            ctx.accounts.turn.state == TurnState::CardsDealt,
            InBetweenError::TurnNotReady
        );
        require!(
            ctx.accounts.payer.key() == ctx.accounts.table.players[ctx.accounts.table.current_turn_index as usize],
            InBetweenError::NotYourTurn
        );

        let tbl_id = ctx.accounts.table.table_id;
        let cur_idx = ctx.accounts.table.current_turn_index as usize;
        let num_players = ctx.accounts.table.players.len() as u8;
        let next_idx = (ctx.accounts.table.current_turn_index + 1) % num_players;
        let next_player = ctx.accounts.table.players[next_idx as usize];
        let turn_key = ctx.accounts.turn.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        ctx.accounts.table.balances[cur_idx] = ctx.accounts.table.balances[cur_idx]
            .checked_sub(SKIP_FEE as i64)
            .unwrap();
        ctx.accounts.table.pot = ctx.accounts.table.pot.checked_add(SKIP_FEE).unwrap();
        ctx.accounts.table.current_turn_index = next_idx;

        ctx.accounts.table.turn_count = ctx.accounts.table.turn_count.checked_add(1).unwrap();
        let turn_count = ctx.accounts.table.turn_count;

        let turn = &mut ctx.accounts.turn;
        turn.player = next_player;
        turn.card_one = 0;
        turn.card_two = 0;
        turn.card_three = None;
        turn.bet_amount = 0;
        turn.state = TurnState::WaitingForCards;
        turn.pair_direction = None;

        let seed = vrf_seed(tbl_id, turn_count, 0);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::CallbackDealCards::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: turn_key,
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Turn skipped on table {}", tbl_id);
        Ok(())
    }

    /// Mark the game as finished (can be called by host when ready to end).
    /// In practice the game ends when pot == 0 (auto-set in callback_resolve_turn).
    pub fn finish_game(ctx: Context<FinishGameCtx>, _table_id: u64) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(
            table.state == TableState::Active,
            InBetweenError::GameNotActive
        );
        require!(
            ctx.accounts.payer.key() == table.players[0],
            InBetweenError::NotHost
        );

        table.state = TableState::Finished;
        msg!("Table {} finished by host", table.table_id);
        Ok(())
    }

    /// Mark a player as settled after game ends + undelegation.
    /// Called on base layer per player — actual credit payout is via off-chain API.
    pub fn settle_table(ctx: Context<SettleTableCtx>, _table_id: u64) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(
            table.state == TableState::Finished,
            InBetweenError::GameNotFinished
        );

        let player = ctx.accounts.payer.key();
        let player_idx = table
            .players
            .iter()
            .position(|p| *p == player)
            .ok_or(InBetweenError::NotAPlayer)?;

        require!(
            !table.settled[player_idx],
            InBetweenError::AlreadySettled
        );

        table.settled[player_idx] = true;

        msg!(
            "Player {} settled on table {} (balance: {})",
            player,
            table.table_id,
            table.balances[player_idx]
        );
        Ok(())
    }

    /// Close the table (reclaim rent). Requires all players to be settled first.
    pub fn close_table(ctx: Context<CloseTableCtx>, _table_id: u64) -> Result<()> {
        let table = &ctx.accounts.table;
        require!(
            table.state == TableState::Finished,
            InBetweenError::GameNotFinished
        );
        require!(
            table.settled.iter().all(|s| *s),
            InBetweenError::NotAllSettled
        );

        msg!("Table {} closed", table.table_id);
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn vrf_seed(table_id: u64, turn_count: u32, phase: u8) -> [u8; 32] {
    let mut seed = [0u8; 32];
    seed[..8].copy_from_slice(&table_id.to_le_bytes());
    seed[8..12].copy_from_slice(&turn_count.to_le_bytes());
    seed[12] = phase; // 0 = deal, 1 = bet
    seed
}

// ---------------------------------------------------------------------------
// Account state
// ---------------------------------------------------------------------------

#[account]
pub struct Table {
    pub table_id: u64,
    pub players: Vec<Pubkey>,
    pub buy_in_amount: u64,
    pub pot: u64,
    pub current_turn_index: u8,
    pub state: TableState,
    pub max_players: u8,
    pub bump: u8,
    pub turn_count: u32,
    /// Per-player net P&L in base units (positive = winnings, negative = losses)
    pub balances: Vec<i64>,
    /// Whether each player has been settled (credits paid out) after game ends
    pub settled: Vec<bool>,
}

#[account]
pub struct Turn {
    pub table_id: u64,
    pub player: Pubkey,
    pub card_one: u8,
    pub card_two: u8,
    pub card_three: Option<u8>,
    pub bet_amount: u64,
    pub state: TurnState,
    pub bump: u8,
    /// For pairs (card_one == card_two): Some(1) = up, Some(2) = down, None = N/A
    pub pair_direction: Option<u8>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum TableState {
    WaitingForPlayers,
    Active,
    Finished,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum TurnState {
    WaitingForCards,
    CardsDealt,
    BetPlaced,
    Resolved,
}

// ---------------------------------------------------------------------------
// Contexts — No token accounts needed, credits are handled off-chain
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(table_id: u64, buy_in_amount: u64, max_players: u8)]
pub struct CreateTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = TABLE_ACCOUNT_SIZE,
        seeds = [b"table", table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub table: Account<'info, Table>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct JoinTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct StartGameCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,

    #[account(
        init,
        payer = payer,
        space = TURN_ACCOUNT_SIZE,
        seeds = [b"turn", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub turn: Account<'info, Turn>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct DelegateTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// CHECK: Table PDA to delegate
    #[account(mut, del)]
    pub table: AccountInfo<'info>,

    /// CHECK: Turn PDA to delegate
    #[account(mut, del)]
    pub turn: AccountInfo<'info>,
}

#[commit]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct UndelegateTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        seeds = [b"turn", table.table_id.to_le_bytes().as_ref()],
        bump = turn.bump,
    )]
    pub turn: Account<'info, Turn>,
}

#[derive(Accounts)]
pub struct CallbackDealCardsCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub turn: Account<'info, Turn>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64, bet_amount: u64)]
pub struct PlaceBetCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        seeds = [b"turn", table.table_id.to_le_bytes().as_ref()],
        bump = turn.bump,
    )]
    pub turn: Account<'info, Turn>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CallbackResolveTurnCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub turn: Account<'info, Turn>,

    #[account(mut)]
    pub table: Account<'info, Table>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct DealNextCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        seeds = [b"turn", table.table_id.to_le_bytes().as_ref()],
        bump = turn.bump,
    )]
    pub turn: Account<'info, Turn>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct SkipTurnCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,

    #[account(
        mut,
        seeds = [b"turn", table.table_id.to_le_bytes().as_ref()],
        bump = turn.bump,
    )]
    pub turn: Account<'info, Turn>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct FinishGameCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct SettleTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, Table>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct CloseTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
        close = payer,
    )]
    pub table: Account<'info, Table>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum InBetweenError {
    #[msg("Invalid max players — must be 1–8")]
    InvalidMaxPlayers,
    #[msg("Buy-in must be greater than zero")]
    InvalidBuyIn,
    #[msg("Table is not in WaitingForPlayers state")]
    TableNotWaiting,
    #[msg("Table is full")]
    TableFull,
    #[msg("Player has already joined this table")]
    AlreadyJoined,
    #[msg("Only the host (first player) can start the game")]
    NotHost,
    #[msg("Need at least 1 player to start")]
    NotEnoughPlayers,
    #[msg("Game is not active")]
    GameNotActive,
    #[msg("Turn is not ready for betting (cards not dealt yet)")]
    TurnNotReady,
    #[msg("It is not your turn")]
    NotYourTurn,
    #[msg("Bet amount must be greater than zero")]
    InvalidBetAmount,
    #[msg("Bet cannot exceed the pot")]
    BetExceedsPot,
    #[msg("Game is not finished yet")]
    GameNotFinished,
    #[msg("Turn has not been resolved yet")]
    TurnNotResolved,
    #[msg("Player is not a member of this table")]
    NotAPlayer,
    #[msg("Player has already been settled")]
    AlreadySettled,
    #[msg("Not all players have been settled yet")]
    NotAllSettled,
}
