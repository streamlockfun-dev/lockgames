#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked,
};
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{
    create_request_randomness_ix, RequestRandomnessParams,
};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("6QMUAQtYqv7VXdtv3nevyvFKfSYrcC46hczskr532Vq2");

const MAX_PLAYERS: usize = 8;
const SKIP_FEE: u64 = 10_000_000; // 0.01 $GAME (base units)
const TABLE_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 4 + (32 * MAX_PLAYERS) // players vec
    + 8   // buy_in_amount
    + 8   // pot
    + 1   // current_turn_index
    + 1   // state
    + 1   // max_players
    + 1   // bump
    + 4;  // turn_count

const TURN_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 32  // player
    + 1   // card_one
    + 1   // card_two
    + 1 + 1 // Option<u8> card_three
    + 8   // bet_amount
    + 1   // state
    + 1;  // bump

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod in_between {
    use super::*;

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

        // Transfer buy-in $GAME from player to escrow vault
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.payer_game_account.to_account_info(),
                    to: ctx.accounts.escrow_vault.to_account_info(),
                    authority: ctx.accounts.payer.to_account_info(),
                    mint: ctx.accounts.game_mint.to_account_info(),
                },
            ),
            buy_in_amount,
            ctx.accounts.game_mint.decimals,
        )?;

        msg!("Table {} created by {}", table_id, ctx.accounts.payer.key());
        Ok(())
    }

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

        // Transfer buy-in $GAME
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.payer_game_account.to_account_info(),
                    to: ctx.accounts.escrow_vault.to_account_info(),
                    authority: ctx.accounts.payer.to_account_info(),
                    mint: ctx.accounts.game_mint.to_account_info(),
                },
            ),
            table.buy_in_amount,
            ctx.accounts.game_mint.decimals,
        )?;

        table.players.push(player);
        table.pot = table.pot.checked_add(table.buy_in_amount).unwrap();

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

    pub fn place_bet(ctx: Context<PlaceBetCtx>, _table_id: u64, bet_amount: u64) -> Result<()> {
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
        let escrow_vault_key = ctx.accounts.escrow_vault.key();
        let payer_game_key = ctx.accounts.payer_game_account.key();
        let game_mint_key = ctx.accounts.game_mint.key();
        let token_program_key = ctx.accounts.token_program.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        // Pre-deposit 2x bet $GAME into escrow (worst case: post penalty)
        let deposit = bet_amount.checked_mul(2).unwrap();
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.payer_game_account.to_account_info(),
                    to: ctx.accounts.escrow_vault.to_account_info(),
                    authority: ctx.accounts.payer.to_account_info(),
                    mint: ctx.accounts.game_mint.to_account_info(),
                },
            ),
            deposit,
            ctx.accounts.game_mint.decimals,
        )?;

        ctx.accounts.table.turn_count = ctx.accounts.table.turn_count.checked_add(1).unwrap();
        let turn_count = ctx.accounts.table.turn_count;

        ctx.accounts.turn.bet_amount = bet_amount;
        ctx.accounts.turn.state = TurnState::BetPlaced;

        // Request VRF for card_three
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
                SerializableAccountMeta {
                    pubkey: escrow_vault_key,
                    is_signer: false,
                    is_writable: true,
                },
                SerializableAccountMeta {
                    pubkey: payer_game_key,
                    is_signer: false,
                    is_writable: true,
                },
                SerializableAccountMeta {
                    pubkey: game_mint_key,
                    is_signer: false,
                    is_writable: false,
                },
                SerializableAccountMeta {
                    pubkey: token_program_key,
                    is_signer: false,
                    is_writable: false,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Bet placed: {} $GAME on table {}", bet_amount, tbl_id);
        Ok(())
    }

    pub fn callback_resolve_turn(
        ctx: Context<CallbackResolveTurnCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let table_id = ctx.accounts.table.table_id;
        let table_bump = ctx.accounts.table.bump;

        let turn = &mut ctx.accounts.turn;
        let table = &mut ctx.accounts.table;

        let card_three = (randomness[0] % 13) + 1;
        turn.card_three = Some(card_three);
        turn.state = TurnState::Resolved;

        let c1 = turn.card_one;
        let c2 = turn.card_two;
        let bet = turn.bet_amount;

        let (low, high) = if c1 < c2 { (c1, c2) } else { (c2, c1) };
        let is_between = card_three > low && card_three < high;
        let is_post = card_three == c1 || card_three == c2;

        let refund: u64;
        if is_between {
            refund = bet.checked_mul(3).unwrap();
            table.pot = table.pot.checked_sub(bet).unwrap();
            msg!("WIN! Card {} is between {} and {}", card_three, c1, c2);
        } else if is_post {
            refund = 0;
            table.pot = table.pot.checked_add(bet.checked_mul(2).unwrap()).unwrap();
            msg!("POST! Card {} hits a post ({}, {})", card_three, c1, c2);
        } else {
            refund = bet;
            table.pot = table.pot.checked_add(bet).unwrap();
            msg!("LOSS. Card {} is outside {} and {}", card_three, c1, c2);
        }

        // Transfer refund $GAME from escrow vault to player, signed by table PDA
        if refund > 0 {
            let table_id_bytes = table_id.to_le_bytes();
            let table_seeds: &[&[u8]] = &[
                b"table",
                &table_id_bytes,
                &[table_bump],
            ];

            let table_info = table.to_account_info();
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.escrow_vault.to_account_info(),
                        to: ctx.accounts.player_game_account.to_account_info(),
                        authority: table_info,
                        mint: ctx.accounts.game_mint.to_account_info(),
                    },
                    &[table_seeds],
                ),
                refund,
                ctx.accounts.game_mint.decimals,
            )?;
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
        let num_players = ctx.accounts.table.players.len() as u8;
        let cur_idx = ctx.accounts.table.current_turn_index;
        let next_idx = (cur_idx + 1) % num_players;
        let next_player = ctx.accounts.table.players[next_idx as usize];
        let turn_key = ctx.accounts.turn.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        // Pay skip fee in $GAME
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.payer_game_account.to_account_info(),
                    to: ctx.accounts.escrow_vault.to_account_info(),
                    authority: ctx.accounts.payer.to_account_info(),
                    mint: ctx.accounts.game_mint.to_account_info(),
                },
            ),
            SKIP_FEE,
            ctx.accounts.game_mint.decimals,
        )?;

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

    pub fn close_table(ctx: Context<CloseTableCtx>, _table_id: u64) -> Result<()> {
        let table = &ctx.accounts.table;
        require!(
            table.state == TableState::Finished,
            InBetweenError::GameNotFinished
        );

        let table_id_bytes = table.table_id.to_le_bytes();
        let table_bump = table.bump;
        let table_seeds: &[&[u8]] = &[
            b"table",
            &table_id_bytes,
            &[table_bump],
        ];

        // Transfer remaining $GAME from escrow vault to host
        let vault_balance = ctx.accounts.escrow_vault.amount;
        if vault_balance > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.escrow_vault.to_account_info(),
                        to: ctx.accounts.host_game_account.to_account_info(),
                        authority: ctx.accounts.table.to_account_info(),
                        mint: ctx.accounts.game_mint.to_account_info(),
                    },
                    &[table_seeds],
                ),
                vault_balance,
                ctx.accounts.game_mint.decimals,
            )?;
        }

        // Close the escrow vault token account, reclaim rent to payer
        token_interface::close_account(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                CloseAccount {
                    account: ctx.accounts.escrow_vault.to_account_info(),
                    destination: ctx.accounts.payer.to_account_info(),
                    authority: ctx.accounts.table.to_account_info(),
                },
                &[table_seeds],
            ),
        )?;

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
// Contexts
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

    /// $GAME token mint
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// Escrow vault token account — holds $GAME, authority = table PDA
    #[account(
        init,
        payer = payer,
        token::mint = game_mint,
        token::authority = table,
        token::token_program = token_program,
        seeds = [b"escrow_vault", table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub escrow_vault: InterfaceAccount<'info, TokenAccount>,

    /// Player's $GAME token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = payer,
        token::token_program = token_program,
    )]
    pub payer_game_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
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

    /// $GAME token mint
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// Escrow vault token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = table,
        token::token_program = token_program,
        seeds = [b"escrow_vault", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub escrow_vault: InterfaceAccount<'info, TokenAccount>,

    /// Player's $GAME token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = payer,
        token::token_program = token_program,
    )]
    pub payer_game_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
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

    /// $GAME token mint
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// Escrow vault token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = table,
        token::token_program = token_program,
        seeds = [b"escrow_vault", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub escrow_vault: InterfaceAccount<'info, TokenAccount>,

    /// Player's $GAME token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = payer,
        token::token_program = token_program,
    )]
    pub payer_game_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,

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

    /// Escrow vault token account — validated by seeds
    #[account(
        mut,
        seeds = [b"escrow_vault", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub escrow_vault: InterfaceAccount<'info, TokenAccount>,

    /// Player's $GAME token account to receive refund
    #[account(mut)]
    pub player_game_account: InterfaceAccount<'info, TokenAccount>,

    /// $GAME token mint
    pub game_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Interface<'info, TokenInterface>,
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

    /// $GAME token mint
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// Escrow vault token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = table,
        token::token_program = token_program,
        seeds = [b"escrow_vault", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub escrow_vault: InterfaceAccount<'info, TokenAccount>,

    /// Player's $GAME token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = payer,
        token::token_program = token_program,
    )]
    pub payer_game_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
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

    /// $GAME token mint
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// Escrow vault token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = table,
        token::token_program = token_program,
        seeds = [b"escrow_vault", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub escrow_vault: InterfaceAccount<'info, TokenAccount>,

    /// Host's $GAME token account to receive remaining tokens
    #[account(
        mut,
        token::mint = game_mint,
        token::token_program = token_program,
    )]
    pub host_game_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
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
}
