#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{
    create_request_randomness_ix, RequestRandomnessParams,
};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("9Yumkq4NrNGSfwukS37P9tbrvDFfEvUTRG1CjCk9BEbs");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_PLAYERS: usize = 7;
// Account sizes
const TABLE_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 4 + (32 * MAX_PLAYERS) // players vec
    + 8   // max_bet_lamports
    + 1   // max_players
    + 1   // state (TableState)
    + 4   // round_count
    + 1   // bump
    + 8;  // created_at

const ROUND_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 4   // round_number
    + 1   // phase
    + 4 + (PLAYER_HAND_SIZE * MAX_PLAYERS) // player_hands vec
    + 4 + (DEALT_CARD_SIZE * 3) // dealer_hand vec (max 3 cards)
    + 1   // dealer_score
    + 1   // decision_index
    + 1   // vrf_count (for unique seeds)
    + 1;  // bump

const DEALT_CARD_SIZE: usize = 1 + 1; // rank + suit_byte
const PLAYER_HAND_SIZE: usize = 32  // player pubkey
    + 4 + (DEALT_CARD_SIZE * 3) // cards vec (max 3)
    + 1   // score
    + 1   // action
    + 1 + 1; // Option<outcome>

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod baccarat {
    use super::*;

    /// Host creates a new baccarat table and joins as the first player.
    pub fn create_table(
        ctx: Context<CreateTableCtx>,
        table_id: u64,
        max_bet_lamports: u64,
        max_players: u8,
    ) -> Result<()> {
        require!(
            max_players >= 1 && max_players <= MAX_PLAYERS as u8,
            BaccaratError::InvalidMaxPlayers
        );
        require!(max_bet_lamports > 0, BaccaratError::InvalidBetAmount);

        let table = &mut ctx.accounts.table;
        table.table_id = table_id;
        table.players = vec![ctx.accounts.payer.key()];
        table.max_bet_lamports = max_bet_lamports;
        table.max_players = max_players;
        table.state = TableState::WaitingForPlayers;
        table.round_count = 0;
        table.bump = ctx.bumps.table;
        table.created_at = Clock::get()?.unix_timestamp;

        msg!("Baccarat table {} created by {}", table_id, ctx.accounts.payer.key());
        Ok(())
    }

    /// A player joins an existing table.
    pub fn join_table(ctx: Context<JoinTableCtx>, _table_id: u64) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(
            table.state == TableState::WaitingForPlayers,
            BaccaratError::TableNotWaiting
        );
        require!(
            (table.players.len() as u8) < table.max_players,
            BaccaratError::TableFull
        );

        let player = ctx.accounts.payer.key();
        require!(
            !table.players.contains(&player),
            BaccaratError::AlreadyJoined
        );

        table.players.push(player);
        msg!("Player {} joined baccarat table {}", player, table.table_id);
        Ok(())
    }

    /// Host starts the game — transitions WaitingForPlayers → Active.
    pub fn start_game(ctx: Context<StartGameCtx>, _table_id: u64) -> Result<()> {
        require!(
            ctx.accounts.table.state == TableState::WaitingForPlayers,
            BaccaratError::TableNotWaiting
        );
        require!(
            ctx.accounts.payer.key() == ctx.accounts.table.players[0],
            BaccaratError::NotHost
        );

        ctx.accounts.table.state = TableState::Active;
        msg!("Baccarat game started on table {}", ctx.accounts.table.table_id);
        Ok(())
    }

    /// Start a new round — creates Round PDA and requests VRF to deal cards.
    pub fn start_round(ctx: Context<StartRoundCtx>, _table_id: u64) -> Result<()> {
        let table = &ctx.accounts.table;
        require!(table.state == TableState::Active, BaccaratError::GameNotActive);

        let round_number = table.round_count + 1;
        let tbl_id = table.table_id;
        let round_key = ctx.accounts.round.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        // Initialize empty player hands for each player at the table
        let player_hands: Vec<PlayerHand> = table
            .players
            .iter()
            .map(|p| PlayerHand {
                player: *p,
                cards: vec![],
                score: 0,
                action: PlayerAction::Waiting,
                outcome: None,
            })
            .collect();

        let round = &mut ctx.accounts.round;
        round.table_id = tbl_id;
        round.round_number = round_number;
        round.phase = RoundPhase::Dealing;
        round.player_hands = player_hands;
        round.dealer_hand = vec![];
        round.dealer_score = 0;
        round.decision_index = 0;
        round.vrf_count = 0;
        round.bump = ctx.bumps.round;

        // Request VRF to deal initial cards (2 per player + 2 for dealer)
        let seed = vrf_seed(tbl_id, round_number, 0, 0);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::CallbackDealCards::DISCRIMINATOR
                .to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: round_key,
                    is_signer: false,
                    is_writable: true,
                },
                SerializableAccountMeta {
                    pubkey: ctx.accounts.table.key(),
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Round {} dealing on table {}", round_number, tbl_id);
        Ok(())
    }

    /// VRF callback — deals 2 cards to each player + 2 to dealer.
    pub fn callback_deal_cards(
        ctx: Context<CallbackDealCardsCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let round = &mut ctx.accounts.round;
        let table = &mut ctx.accounts.table;

        let num_players = round.player_hands.len();
        // We need 2 cards per player + 2 for dealer = (num_players + 1) * 2 bytes for rank
        // and same number for suit bytes.
        // Use bytes: [0..n) for ranks, [16..16+n) for suit bytes (wrapping within 32 bytes)
        // Deal 2 cards to each player
        for i in 0..num_players {
            let r1_idx = (i * 2) % 32;
            let r2_idx = (i * 2 + 1) % 32;
            let s1_idx = (16 + i * 2) % 32;
            let s2_idx = (16 + i * 2 + 1) % 32;

            let c1 = DealtCard {
                rank: (randomness[r1_idx] % 13) + 1,
                suit_byte: randomness[s1_idx],
            };
            let c2 = DealtCard {
                rank: (randomness[r2_idx] % 13) + 1,
                suit_byte: randomness[s2_idx],
            };

            let score = baccarat_hand_score(&[c1.rank, c2.rank]);
            round.player_hands[i].cards = vec![c1, c2];
            round.player_hands[i].score = score;
        }

        // Deal 2 cards to dealer
        let d1_idx = (num_players * 2) % 32;
        let d2_idx = (num_players * 2 + 1) % 32;
        let ds1_idx = (16 + num_players * 2) % 32;
        let ds2_idx = (16 + num_players * 2 + 1) % 32;

        let d1 = DealtCard {
            rank: (randomness[d1_idx] % 13) + 1,
            suit_byte: randomness[ds1_idx],
        };
        let d2 = DealtCard {
            rank: (randomness[d2_idx] % 13) + 1,
            suit_byte: randomness[ds2_idx],
        };
        round.dealer_score = baccarat_hand_score(&[d1.rank, d2.rank]);
        round.dealer_hand = vec![d1, d2];

        // Check for naturals (8 or 9 on first two cards)
        let dealer_natural = round.dealer_score >= 8;
        let any_player_natural = round
            .player_hands
            .iter()
            .any(|h| h.score >= 8);

        if dealer_natural || any_player_natural {
            // Natural: all players stand, skip to resolved
            for hand in round.player_hands.iter_mut() {
                hand.action = PlayerAction::Stand;
            }
            // Resolve immediately
            resolve_round(round);
        } else {
            // Transition to player decisions
            round.phase = RoundPhase::PlayerDecisions;
            round.decision_index = 0;
        }

        table.round_count = round.round_number;

        msg!(
            "Cards dealt for round {} on table {}",
            round.round_number,
            round.table_id
        );
        Ok(())
    }

    /// Player chooses Draw or Stand during PlayerDecisions phase.
    /// If Draw, requests VRF for a third card.
    /// If Stand, advances to next player or dealer turn.
    pub fn player_decide(
        ctx: Context<PlayerDecideCtx>,
        _table_id: u64,
        action: u8, // 0 = Stand, 1 = Draw
    ) -> Result<()> {
        // Validate state before any mutable borrows
        require!(
            ctx.accounts.round.phase == RoundPhase::PlayerDecisions,
            BaccaratError::WrongPhase
        );
        let idx = ctx.accounts.round.decision_index as usize;
        require!(
            idx < ctx.accounts.round.player_hands.len(),
            BaccaratError::InvalidDecisionIndex
        );
        require!(
            ctx.accounts.payer.key() == ctx.accounts.round.player_hands[idx].player,
            BaccaratError::NotYourTurn
        );
        require!(
            ctx.accounts.round.player_hands[idx].action == PlayerAction::Waiting,
            BaccaratError::AlreadyDecided
        );
        require!(action <= 1, BaccaratError::InvalidAction);

        // Extract values needed for VRF before mutable borrow
        let round_key = ctx.accounts.round.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();
        let tbl_id = ctx.accounts.round.table_id;
        let rn = ctx.accounts.round.round_number;
        let num_hands = ctx.accounts.round.player_hands.len();

        if action == 0 {
            // Stand — no third card
            let round = &mut ctx.accounts.round;
            round.player_hands[idx].action = PlayerAction::Stand;

            let next_idx = idx + 1;
            if next_idx >= num_hands {
                dealer_turn(round);
            } else {
                round.decision_index = next_idx as u8;
            }
        } else {
            // Draw — request VRF for third card
            let round = &mut ctx.accounts.round;
            round.player_hands[idx].action = PlayerAction::Draw;
            round.vrf_count += 1;
            let vc = round.vrf_count;

            let seed = vrf_seed(tbl_id, rn, vc, 1);
            let ix = create_request_randomness_ix(RequestRandomnessParams {
                payer: payer_key,
                oracle_queue: queue_key,
                callback_program_id: ID,
                callback_discriminator:
                    crate::instruction::CallbackPlayerDraw::DISCRIMINATOR.to_vec(),
                caller_seed: seed,
                accounts_metas: Some(vec![SerializableAccountMeta {
                    pubkey: round_key,
                    is_signer: false,
                    is_writable: true,
                }]),
                ..Default::default()
            });
            ctx.accounts
                .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        }

        Ok(())
    }

    /// VRF callback — gives a player their third card, then advances.
    pub fn callback_player_draw(
        ctx: Context<CallbackPlayerDrawCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let round = &mut ctx.accounts.round;
        let idx = round.decision_index as usize;

        let card = DealtCard {
            rank: (randomness[0] % 13) + 1,
            suit_byte: randomness[16],
        };
        round.player_hands[idx].cards.push(card);
        round.player_hands[idx].score =
            baccarat_hand_score_from_hand(&round.player_hands[idx].cards);

        // Advance to next player or dealer
        let next_idx = idx + 1;
        if next_idx >= round.player_hands.len() {
            // All players done — dealer turn
            dealer_turn(round);
        } else {
            round.decision_index = next_idx as u8;
        }

        msg!("Player {} drew third card", round.player_hands[idx].player);
        Ok(())
    }

    /// VRF callback — gives dealer third card and resolves the round.
    pub fn callback_dealer_draw(
        ctx: Context<CallbackDealerDrawCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let round = &mut ctx.accounts.round;

        let card = DealtCard {
            rank: (randomness[0] % 13) + 1,
            suit_byte: randomness[16],
        };
        round.dealer_hand.push(card);
        round.dealer_score = baccarat_hand_score_from_hand(&round.dealer_hand);

        // Resolve outcomes
        resolve_round(round);

        msg!("Dealer drew third card, round resolved");
        Ok(())
    }

    /// Called after a round is resolved to allow starting a new round.
    /// Closes the Round PDA, returning rent to payer.
    pub fn next_round(ctx: Context<NextRoundCtx>, _table_id: u64) -> Result<()> {
        require!(
            ctx.accounts.round.phase == RoundPhase::Resolved,
            BaccaratError::RoundNotResolved
        );
        // The Round account is closed by the `close = payer` constraint.
        msg!("Round closed, ready for next round");
        Ok(())
    }

    /// Close the table after the game is finished.
    pub fn close_table(ctx: Context<CloseTableCtx>, _table_id: u64) -> Result<()> {
        let table = &ctx.accounts.table;
        require!(
            table.state == TableState::Active || table.state == TableState::Finished,
            BaccaratError::GameNotActive
        );
        require!(
            ctx.accounts.payer.key() == table.players[0],
            BaccaratError::NotHost
        );

        // Table account is closed by `close = payer` constraint
        msg!("Baccarat table {} closed", table.table_id);
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Game logic helpers
// ---------------------------------------------------------------------------

fn baccarat_card_value(rank: u8) -> u8 {
    if rank >= 10 { 0 } else { rank }
}

fn baccarat_hand_score(ranks: &[u8]) -> u8 {
    let sum: u8 = ranks.iter().map(|r| baccarat_card_value(*r)).sum();
    sum % 10
}

fn baccarat_hand_score_from_hand(cards: &[DealtCard]) -> u8 {
    let ranks: Vec<u8> = cards.iter().map(|c| c.rank).collect();
    baccarat_hand_score(&ranks)
}

/// Standard baccarat banker drawing tableau.
fn banker_should_draw(banker_score: u8, player_third_card: Option<u8>) -> bool {
    match player_third_card {
        None => banker_score <= 5,
        Some(p3_rank) => {
            let p3 = baccarat_card_value(p3_rank);
            match banker_score {
                0 | 1 | 2 => true,
                3 => p3 != 8,
                4 => p3 >= 2 && p3 <= 7,
                5 => p3 >= 4 && p3 <= 7,
                6 => p3 == 6 || p3 == 7,
                _ => false, // 7, 8, 9 stand
            }
        }
    }
}

/// After all players have decided, handle dealer logic.
/// If dealer should draw, we need VRF — set phase to DealerTurn.
/// If dealer stands, resolve immediately.
fn dealer_turn(round: &mut Round) {
    // Find the "player third card" for the banker drawing tableau.
    // In multi-player baccarat, use the first player's third card if any drew.
    let player_third = round
        .player_hands
        .iter()
        .find(|h| h.cards.len() == 3)
        .map(|h| h.cards[2].rank);

    if banker_should_draw(round.dealer_score, player_third) {
        // Need VRF for dealer third card — set phase so frontend can trigger
        round.phase = RoundPhase::DealerTurn;
    } else {
        // Dealer stands — resolve immediately
        resolve_round(round);
    }
}

/// Compare each player's score to dealer's score and set outcomes.
fn resolve_round(round: &mut Round) {
    let d_score = round.dealer_score;
    for hand in round.player_hands.iter_mut() {
        hand.outcome = Some(if hand.score > d_score {
            RoundOutcome::Win
        } else if hand.score < d_score {
            RoundOutcome::Lose
        } else {
            RoundOutcome::Tie
        });
    }
    round.phase = RoundPhase::Resolved;
}

fn vrf_seed(table_id: u64, round_number: u32, vrf_count: u8, phase: u8) -> [u8; 32] {
    let mut seed = [0u8; 32];
    seed[..8].copy_from_slice(&table_id.to_le_bytes());
    seed[8..12].copy_from_slice(&round_number.to_le_bytes());
    seed[12] = vrf_count;
    seed[13] = phase; // 0 = deal, 1 = player_draw, 2 = dealer_draw
    seed
}

// ---------------------------------------------------------------------------
// Account state
// ---------------------------------------------------------------------------

#[account]
pub struct BaccaratTable {
    pub table_id: u64,
    pub players: Vec<Pubkey>,
    pub max_bet_lamports: u64,
    pub max_players: u8,
    pub state: TableState,
    pub round_count: u32,
    pub bump: u8,
    pub created_at: i64,
}

#[account]
pub struct Round {
    pub table_id: u64,
    pub round_number: u32,
    pub phase: RoundPhase,
    pub player_hands: Vec<PlayerHand>,
    pub dealer_hand: Vec<DealtCard>,
    pub dealer_score: u8,
    pub decision_index: u8,
    pub vrf_count: u8,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct DealtCard {
    pub rank: u8,     // 1-13
    pub suit_byte: u8, // raw randomness byte for suit derivation
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PlayerHand {
    pub player: Pubkey,
    pub cards: Vec<DealtCard>,
    pub score: u8,
    pub action: PlayerAction,
    pub outcome: Option<RoundOutcome>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum TableState {
    WaitingForPlayers,
    Active,
    Finished,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum RoundPhase {
    Idle,
    Dealing,
    PlayerDecisions,
    DealerTurn,
    Revealing,
    Resolved,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum PlayerAction {
    Waiting,
    Draw,
    Stand,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum RoundOutcome {
    Win,
    Lose,
    Tie,
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(table_id: u64, max_bet_lamports: u64, max_players: u8)]
pub struct CreateTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = TABLE_ACCOUNT_SIZE,
        seeds = [b"baccarat_table", table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct JoinTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct StartGameCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct StartRoundCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        init,
        payer = payer,
        space = ROUND_ACCOUNT_SIZE,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub round: Account<'info, Round>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CallbackDealCardsCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub round: Account<'info, Round>,

    #[account(mut)]
    pub table: Account<'info, BaccaratTable>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64, action: u8)]
pub struct PlayerDecideCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_round", round.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,

    /// CHECK: Oracle queue for VRF (only used if player draws)
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CallbackPlayerDrawCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub round: Account<'info, Round>,
}

#[derive(Accounts)]
pub struct CallbackDealerDrawCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub round: Account<'info, Round>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct NextRoundCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_round", round.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
        close = payer,
    )]
    pub round: Account<'info, Round>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct CloseTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
        close = payer,
    )]
    pub table: Account<'info, BaccaratTable>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum BaccaratError {
    #[msg("Invalid max players — must be 1–7")]
    InvalidMaxPlayers,
    #[msg("Bet amount must be greater than zero")]
    InvalidBetAmount,
    #[msg("Table is not in WaitingForPlayers state")]
    TableNotWaiting,
    #[msg("Table is full")]
    TableFull,
    #[msg("Player has already joined this table")]
    AlreadyJoined,
    #[msg("Only the host can perform this action")]
    NotHost,
    #[msg("Game is not active")]
    GameNotActive,
    #[msg("Wrong phase for this action")]
    WrongPhase,
    #[msg("Invalid decision index")]
    InvalidDecisionIndex,
    #[msg("It is not your turn to decide")]
    NotYourTurn,
    #[msg("Player has already decided")]
    AlreadyDecided,
    #[msg("Invalid action — must be 0 (Stand) or 1 (Draw)")]
    InvalidAction,
    #[msg("Round has not been resolved yet")]
    RoundNotResolved,
}
