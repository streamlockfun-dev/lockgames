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

// PER (Private Ephemeral Rollups) — Permission Program access control
use ephemeral_rollups_sdk::access_control::instructions::{
    CreatePermissionCpiBuilder, DelegatePermissionCpiBuilder,
    CommitAndUndelegatePermissionCpiBuilder, ClosePermissionCpiBuilder,
};
use ephemeral_rollups_sdk::access_control::structs::{
    Member, MembersArgs, TX_LOGS_FLAG, TX_BALANCES_FLAG,
};
use ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID;

declare_id!("AFmWzwWCUKECKbA8cc8U51RwetfLkZNhE5tPjJJGLsBG");

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_PLAYERS: usize = 7;

const TABLE_ACCOUNT_SIZE: usize = 8  // discriminator
    + 8   // table_id
    + 4 + (32 * MAX_PLAYERS) // players vec
    + 8   // buy_in_amount
    + 8   // pot
    + 1   // max_players
    + 1   // state (TableState)
    + 4   // round_count
    + 1   // bump
    + 8   // created_at
    + 4 + (8 * MAX_PLAYERS)  // balances: Vec<i64>
    + 4 + (1 * MAX_PLAYERS); // settled: Vec<bool>

const DEALT_CARD_SIZE: usize = 1 + 1; // rank + suit_byte
const PLAYER_HAND_SIZE: usize = 32  // player pubkey
    + 4 + (DEALT_CARD_SIZE * 3) // cards vec (max 3)
    + 1   // score
    + 1   // action
    + 1 + 1  // Option<outcome>
    + 8;  // bet_amount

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

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[ephemeral]
#[program]
pub mod baccarat {
    use super::*;

    /// Host creates a new baccarat table and joins as the first player.
    /// Buy-in credits are handled off-chain (Supabase).
    pub fn create_table(
        ctx: Context<CreateTableCtx>,
        table_id: u64,
        buy_in_amount: u64,
        max_players: u8,
    ) -> Result<()> {
        require!(
            max_players >= 1 && max_players <= MAX_PLAYERS as u8,
            BaccaratError::InvalidMaxPlayers
        );
        require!(buy_in_amount > 0, BaccaratError::InvalidBuyIn);

        let table = &mut ctx.accounts.table;
        table.table_id = table_id;
        table.players = vec![ctx.accounts.payer.key()];
        table.buy_in_amount = buy_in_amount;
        table.pot = buy_in_amount;
        table.max_players = max_players;
        table.state = TableState::WaitingForPlayers;
        table.round_count = 0;
        table.bump = ctx.bumps.table;
        table.created_at = Clock::get()?.unix_timestamp;
        table.balances = vec![0i64];
        table.settled = vec![false];

        msg!("Baccarat table {} created by {}", table_id, ctx.accounts.payer.key());
        Ok(())
    }

    /// A player joins an existing table. Buy-in credits are handled off-chain.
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
        table.pot = table.pot.checked_add(table.buy_in_amount).unwrap();
        table.balances.push(0i64);
        table.settled.push(false);

        msg!("Player {} joined baccarat table {}", player, table.table_id);
        Ok(())
    }

    /// Host starts the game — transitions WaitingForPlayers → Active.
    /// Also initializes the Round PDA (persistent, reused across rounds).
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

        // Initialize the Round PDA with default values
        let round = &mut ctx.accounts.round;
        round.table_id = ctx.accounts.table.table_id;
        round.round_number = 0;
        round.phase = RoundPhase::Idle;
        round.player_hands = vec![];
        round.dealer_hand = vec![];
        round.dealer_score = 0;
        round.decision_index = 0;
        round.vrf_count = 0;
        round.bump = ctx.bumps.round;

        msg!("Baccarat game started on table {}", ctx.accounts.table.table_id);
        Ok(())
    }

    /// Delegate table + round PDAs to the Ephemeral Rollup validator.
    pub fn delegate_table(ctx: Context<DelegateTableCtx>, table_id: u64) -> Result<()> {
        let table_id_bytes = table_id.to_le_bytes();

        ctx.accounts.delegate_table(
            &ctx.accounts.payer,
            &[b"baccarat_table", &table_id_bytes],
            DelegateConfig {
                commit_frequency_ms: 30_000,
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
            },
        )?;

        ctx.accounts.delegate_round(
            &ctx.accounts.payer,
            &[b"baccarat_round", &table_id_bytes],
            DelegateConfig {
                commit_frequency_ms: 30_000,
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
            },
        )?;

        msg!("Baccarat table {} delegated to ER", table_id);
        Ok(())
    }

    /// Undelegate table + round PDAs back to the base layer.
    pub fn undelegate_table(ctx: Context<UndelegateTableCtx>, _table_id: u64) -> Result<()> {
        ctx.accounts.table.exit(&crate::ID)?;
        ctx.accounts.round.exit(&crate::ID)?;

        commit_and_undelegate_accounts(
            &ctx.accounts.payer.to_account_info(),
            vec![
                &ctx.accounts.table.to_account_info(),
                &ctx.accounts.round.to_account_info(),
            ],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
        )?;

        msg!("Baccarat table {} undelegated from ER", ctx.accounts.table.table_id);
        Ok(())
    }

    /// Start a new round — resets Round PDA, transitions to Betting phase.
    /// Players must place bets before cards are dealt.
    pub fn start_round(ctx: Context<StartRoundCtx>, _table_id: u64) -> Result<()> {
        let table = &ctx.accounts.table;
        require!(table.state == TableState::Active, BaccaratError::GameNotActive);
        require!(
            ctx.accounts.round.phase == RoundPhase::Idle || ctx.accounts.round.phase == RoundPhase::Resolved,
            BaccaratError::WrongPhase
        );

        let round_number = table.round_count + 1;

        // Initialize player hands for each player at the table
        let player_hands: Vec<PlayerHand> = table
            .players
            .iter()
            .map(|p| PlayerHand {
                player: *p,
                cards: vec![],
                score: 0,
                action: PlayerAction::Waiting,
                outcome: None,
                bet_amount: 0,
            })
            .collect();

        let round = &mut ctx.accounts.round;
        round.round_number = round_number;
        round.phase = RoundPhase::Betting;
        round.player_hands = player_hands;
        round.dealer_hand = vec![];
        round.dealer_score = 0;
        round.decision_index = 0;
        round.vrf_count = 0;

        msg!("Round {} started (betting) on table {}", round_number, round.table_id);
        Ok(())
    }

    /// Player places a bet during the Betting phase.
    pub fn place_bet(ctx: Context<PlaceBetCtx>, _table_id: u64, bet_amount: u64) -> Result<()> {
        let round = &mut ctx.accounts.round;
        let table = &ctx.accounts.table;

        require!(round.phase == RoundPhase::Betting, BaccaratError::WrongPhase);
        require!(bet_amount > 0, BaccaratError::InvalidBetAmount);
        require!(bet_amount <= table.pot, BaccaratError::BetExceedsPot);

        let player = ctx.accounts.payer.key();
        let idx = round
            .player_hands
            .iter()
            .position(|h| h.player == player)
            .ok_or(BaccaratError::NotAPlayer)?;

        require!(
            round.player_hands[idx].bet_amount == 0,
            BaccaratError::AlreadyBet
        );

        round.player_hands[idx].bet_amount = bet_amount;

        msg!("Player {} bet {} on table {}", player, bet_amount, round.table_id);
        Ok(())
    }

    /// Host triggers card dealing after all players have placed bets.
    /// Requests VRF, transitions to Dealing phase.
    pub fn deal_cards(ctx: Context<DealCardsCtx>, _table_id: u64) -> Result<()> {
        let round = &ctx.accounts.round;
        let table = &mut ctx.accounts.table;

        require!(round.phase == RoundPhase::Betting, BaccaratError::WrongPhase);
        // Verify all players have placed bets
        require!(
            round.player_hands.iter().all(|h| h.bet_amount > 0),
            BaccaratError::NotAllBet
        );

        let tbl_id = table.table_id;
        table.round_count = table.round_count.checked_add(1).unwrap();
        let round_number = table.round_count;
        let round_key = ctx.accounts.round.key();
        let table_key = ctx.accounts.table.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        // Request VRF for initial card deal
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
                    pubkey: table_key,
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Deal cards requested for round {} on table {}", round_number, tbl_id);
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
            // Natural: all players stand, resolve immediately
            for hand in round.player_hands.iter_mut() {
                hand.action = PlayerAction::Stand;
            }
            resolve_round(round, table);
        } else {
            round.phase = RoundPhase::PlayerDecisions;
            round.decision_index = 0;
        }

        msg!(
            "Cards dealt for round {} on table {}",
            round.round_number,
            round.table_id
        );
        Ok(())
    }

    /// Player chooses Draw or Stand during PlayerDecisions phase.
    pub fn player_decide(
        ctx: Context<PlayerDecideCtx>,
        _table_id: u64,
        action: u8, // 0 = Stand, 1 = Draw
    ) -> Result<()> {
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

        let round_key = ctx.accounts.round.key();
        let table_key = ctx.accounts.table.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();
        let tbl_id = ctx.accounts.round.table_id;
        let rn = ctx.accounts.round.round_number;
        let num_hands = ctx.accounts.round.player_hands.len();

        if action == 0 {
            // Stand
            let round = &mut ctx.accounts.round;
            let table = &mut ctx.accounts.table;
            round.player_hands[idx].action = PlayerAction::Stand;

            let next_idx = idx + 1;
            if next_idx >= num_hands {
                dealer_turn(round, table);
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
                accounts_metas: Some(vec![
                    SerializableAccountMeta {
                        pubkey: round_key,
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
        }

        Ok(())
    }

    /// VRF callback — gives a player their third card, then advances.
    pub fn callback_player_draw(
        ctx: Context<CallbackPlayerDrawCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let round = &mut ctx.accounts.round;
        let table = &mut ctx.accounts.table;
        let idx = round.decision_index as usize;

        let card = DealtCard {
            rank: (randomness[0] % 13) + 1,
            suit_byte: randomness[16],
        };
        round.player_hands[idx].cards.push(card);
        round.player_hands[idx].score =
            baccarat_hand_score_from_hand(&round.player_hands[idx].cards);

        let next_idx = idx + 1;
        if next_idx >= round.player_hands.len() {
            dealer_turn(round, table);
        } else {
            round.decision_index = next_idx as u8;
        }

        msg!("Player {} drew third card", round.player_hands[idx].player);
        Ok(())
    }

    /// Called when phase == DealerTurn. Requests VRF for dealer third card.
    pub fn trigger_dealer_draw(ctx: Context<TriggerDealerDrawCtx>, _table_id: u64) -> Result<()> {
        let round = &mut ctx.accounts.round;
        require!(round.phase == RoundPhase::DealerTurn, BaccaratError::WrongPhase);

        round.vrf_count += 1;
        let vc = round.vrf_count;
        let tbl_id = round.table_id;
        let rn = round.round_number;
        let round_key = ctx.accounts.round.key();
        let table_key = ctx.accounts.table.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        let seed = vrf_seed(tbl_id, rn, vc, 2);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator:
                crate::instruction::CallbackDealerDraw::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: round_key,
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

        msg!("Dealer draw requested for round {} on table {}", rn, tbl_id);
        Ok(())
    }

    /// VRF callback — gives dealer third card and resolves the round.
    pub fn callback_dealer_draw(
        ctx: Context<CallbackDealerDrawCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let round = &mut ctx.accounts.round;
        let table = &mut ctx.accounts.table;

        let card = DealtCard {
            rank: (randomness[0] % 13) + 1,
            suit_byte: randomness[16],
        };
        round.dealer_hand.push(card);
        round.dealer_score = baccarat_hand_score_from_hand(&round.dealer_hand);

        resolve_round(round, table);

        msg!("Dealer drew third card, round resolved");
        Ok(())
    }

    /// Called after a round is resolved to reset for next round.
    pub fn next_round(ctx: Context<NextRoundCtx>, _table_id: u64) -> Result<()> {
        require!(
            ctx.accounts.round.phase == RoundPhase::Resolved,
            BaccaratError::RoundNotResolved
        );
        // Just reset phase — the round PDA is persistent (not closed)
        ctx.accounts.round.phase = RoundPhase::Idle;
        msg!("Round reset, ready for next round");
        Ok(())
    }

    /// Host marks the game as finished.
    pub fn finish_game(ctx: Context<FinishGameCtx>, _table_id: u64) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(
            table.state == TableState::Active,
            BaccaratError::GameNotActive
        );
        require!(
            ctx.accounts.payer.key() == table.players[0],
            BaccaratError::NotHost
        );

        table.state = TableState::Finished;
        msg!("Baccarat table {} finished by host", table.table_id);
        Ok(())
    }

    /// Mark a player as settled after game ends + undelegation.
    pub fn settle_table(ctx: Context<SettleTableCtx>, _table_id: u64) -> Result<()> {
        let table = &mut ctx.accounts.table;
        require!(
            table.state == TableState::Finished,
            BaccaratError::GameNotFinished
        );

        let player = ctx.accounts.payer.key();
        let player_idx = table
            .players
            .iter()
            .position(|p| *p == player)
            .ok_or(BaccaratError::NotAPlayer)?;

        require!(
            !table.settled[player_idx],
            BaccaratError::AlreadySettled
        );

        table.settled[player_idx] = true;

        msg!(
            "Player {} settled on baccarat table {} (balance: {})",
            player,
            table.table_id,
            table.balances[player_idx]
        );
        Ok(())
    }

    /// Close the table + round PDAs (reclaim rent). Requires all players settled.
    pub fn close_table(ctx: Context<CloseTableCtx>, _table_id: u64) -> Result<()> {
        let table = &ctx.accounts.table;
        require!(
            table.state == TableState::Finished,
            BaccaratError::GameNotFinished
        );
        require!(
            table.settled.iter().all(|s| *s),
            BaccaratError::NotAllSettled
        );

        msg!("Baccarat table {} closed", table.table_id);
        Ok(())
    }

    // -----------------------------------------------------------------------
    // PER (Private Ephemeral Rollups) instructions
    // -----------------------------------------------------------------------

    /// Create permission PDAs for table + round with all players as members.
    /// Called after start_game, before delegate_per.
    pub fn create_permission(ctx: Context<CreatePermissionCtx>, table_id: u64) -> Result<()> {
        let table_id_bytes = table_id.to_le_bytes();
        let table_bump = ctx.accounts.table.bump;
        let round_bump = ctx.accounts.round.bump;

        let members: Vec<Member> = ctx.accounts.table.players.iter().map(|p| Member {
            pubkey: *p,
            flags: TX_LOGS_FLAG | TX_BALANCES_FLAG,
        }).collect();

        let table_info = ctx.accounts.table.to_account_info();
        let round_info = ctx.accounts.round.to_account_info();
        let payer_info = ctx.accounts.payer.to_account_info();
        let system_info = ctx.accounts.system_program.to_account_info();

        CreatePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .permissioned_account(&table_info)
            .permission(&ctx.accounts.permission_table)
            .payer(&payer_info)
            .system_program(&system_info)
            .args(MembersArgs { members: Some(members.clone()) })
            .invoke_signed(&[&[b"baccarat_table", &table_id_bytes[..], &[table_bump]]])?;

        let payer_info2 = ctx.accounts.payer.to_account_info();
        let system_info2 = ctx.accounts.system_program.to_account_info();

        CreatePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .permissioned_account(&round_info)
            .permission(&ctx.accounts.permission_round)
            .payer(&payer_info2)
            .system_program(&system_info2)
            .args(MembersArgs { members: Some(members) })
            .invoke_signed(&[&[b"baccarat_round", &table_id_bytes[..], &[round_bump]]])?;

        msg!("Permissions created for baccarat table {}", table_id);
        Ok(())
    }

    /// Delegate both PDAs to TEE via Permission Program.
    pub fn delegate_per(ctx: Context<DelegatePerCtx>, table_id: u64) -> Result<()> {
        let table_id_bytes = table_id.to_le_bytes();
        let table_bump = ctx.accounts.table.bump;
        let round_bump = ctx.accounts.round.bump;

        let table_info = ctx.accounts.table.to_account_info();
        let table_info2 = ctx.accounts.table.to_account_info();
        let round_info = ctx.accounts.round.to_account_info();
        let round_info2 = ctx.accounts.round.to_account_info();
        let payer_info = ctx.accounts.payer.to_account_info();
        let payer_info2 = ctx.accounts.payer.to_account_info();
        let system_info = ctx.accounts.system_program.to_account_info();
        let system_info2 = ctx.accounts.system_program.to_account_info();

        DelegatePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .payer(&payer_info)
            .authority(&table_info, true)
            .permissioned_account(&table_info2, true)
            .permission(&ctx.accounts.permission_table)
            .system_program(&system_info)
            .owner_program(&ctx.accounts.owner_program)
            .delegation_buffer(&ctx.accounts.buffer_table)
            .delegation_record(&ctx.accounts.delegation_record_table)
            .delegation_metadata(&ctx.accounts.delegation_metadata_table)
            .delegation_program(&ctx.accounts.delegation_program)
            .validator(Some(&ctx.accounts.validator))
            .invoke_signed(&[&[b"baccarat_table", &table_id_bytes[..], &[table_bump]]])?;

        DelegatePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .payer(&payer_info2)
            .authority(&round_info, true)
            .permissioned_account(&round_info2, true)
            .permission(&ctx.accounts.permission_round)
            .system_program(&system_info2)
            .owner_program(&ctx.accounts.owner_program)
            .delegation_buffer(&ctx.accounts.buffer_round)
            .delegation_record(&ctx.accounts.delegation_record_round)
            .delegation_metadata(&ctx.accounts.delegation_metadata_round)
            .delegation_program(&ctx.accounts.delegation_program)
            .validator(Some(&ctx.accounts.validator))
            .invoke_signed(&[&[b"baccarat_round", &table_id_bytes[..], &[round_bump]]])?;

        msg!("Baccarat table {} delegated to PER", table_id);
        Ok(())
    }

    /// Commit and undelegate both PDAs from PER back to base layer.
    pub fn undelegate_per(ctx: Context<UndelegatePerCtx>, table_id: u64) -> Result<()> {
        let table_id_bytes = table_id.to_le_bytes();
        let table_bump = ctx.accounts.table.bump;
        let round_bump = ctx.accounts.round.bump;

        ctx.accounts.table.exit(&crate::ID)?;
        ctx.accounts.round.exit(&crate::ID)?;

        let table_info = ctx.accounts.table.to_account_info();
        let table_info2 = ctx.accounts.table.to_account_info();
        let round_info = ctx.accounts.round.to_account_info();
        let round_info2 = ctx.accounts.round.to_account_info();

        CommitAndUndelegatePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .authority(&table_info, true)
            .permissioned_account(&table_info2, true)
            .permission(&ctx.accounts.permission_table)
            .magic_program(&ctx.accounts.magic_program)
            .magic_context(&ctx.accounts.magic_context)
            .invoke_signed(&[&[b"baccarat_table", &table_id_bytes[..], &[table_bump]]])?;

        CommitAndUndelegatePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .authority(&round_info, true)
            .permissioned_account(&round_info2, true)
            .permission(&ctx.accounts.permission_round)
            .magic_program(&ctx.accounts.magic_program)
            .magic_context(&ctx.accounts.magic_context)
            .invoke_signed(&[&[b"baccarat_round", &table_id_bytes[..], &[round_bump]]])?;

        msg!("Baccarat table {} undelegated from PER", table_id);
        Ok(())
    }

    /// Close permission PDAs to reclaim rent.
    pub fn close_permissions(
        ctx: Context<ClosePermissionsCtx>,
        table_id: u64,
        table_bump: u8,
        round_bump: u8,
    ) -> Result<()> {
        let table_id_bytes = table_id.to_le_bytes();
        let payer_info = ctx.accounts.payer.to_account_info();
        let payer_info2 = ctx.accounts.payer.to_account_info();

        ClosePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .payer(&payer_info)
            .authority(&ctx.accounts.table, true)
            .permissioned_account(&ctx.accounts.table, true)
            .permission(&ctx.accounts.permission_table)
            .invoke_signed(&[&[b"baccarat_table", &table_id_bytes[..], &[table_bump]]])?;

        ClosePermissionCpiBuilder::new(&ctx.accounts.permission_program)
            .payer(&payer_info2)
            .authority(&ctx.accounts.round, true)
            .permissioned_account(&ctx.accounts.round, true)
            .permission(&ctx.accounts.permission_round)
            .invoke_signed(&[&[b"baccarat_round", &table_id_bytes[..], &[round_bump]]])?;

        msg!("Permissions closed for baccarat table {}", table_id);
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
fn dealer_turn(round: &mut Round, table: &mut BaccaratTable) {
    let player_third = round
        .player_hands
        .iter()
        .find(|h| h.cards.len() == 3)
        .map(|h| h.cards[2].rank);

    if banker_should_draw(round.dealer_score, player_third) {
        // Need VRF for dealer third card — set phase so frontend triggers trigger_dealer_draw
        round.phase = RoundPhase::DealerTurn;
    } else {
        // Dealer stands — resolve immediately
        resolve_round(round, table);
    }
}

/// Compare each player's score to dealer's score and update balances.
fn resolve_round(round: &mut Round, table: &mut BaccaratTable) {
    let d_score = round.dealer_score;
    for hand in round.player_hands.iter_mut() {
        let idx = table.players.iter().position(|p| *p == hand.player).unwrap();
        let bet = hand.bet_amount;

        if hand.score > d_score {
            hand.outcome = Some(RoundOutcome::Win);
            table.balances[idx] = table.balances[idx]
                .checked_add(bet as i64)
                .unwrap();
            table.pot = table.pot.saturating_sub(bet);
        } else if hand.score < d_score {
            hand.outcome = Some(RoundOutcome::Lose);
            table.balances[idx] = table.balances[idx]
                .checked_sub(bet as i64)
                .unwrap();
            table.pot = table.pot.checked_add(bet).unwrap();
        } else {
            hand.outcome = Some(RoundOutcome::Tie);
        }
    }
    round.phase = RoundPhase::Resolved;

    if table.pot == 0 {
        table.state = TableState::Finished;
        msg!("Game finished! Pot is empty.");
    }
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
    pub buy_in_amount: u64,
    pub pot: u64,
    pub max_players: u8,
    pub state: TableState,
    pub round_count: u32,
    pub bump: u8,
    pub created_at: i64,
    pub balances: Vec<i64>,
    pub settled: Vec<bool>,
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
    pub rank: u8,
    pub suit_byte: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PlayerHand {
    pub player: Pubkey,
    pub cards: Vec<DealtCard>,
    pub score: u8,
    pub action: PlayerAction,
    pub outcome: Option<RoundOutcome>,
    pub bet_amount: u64,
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
    Betting,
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
#[instruction(table_id: u64, buy_in_amount: u64, max_players: u8)]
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

    #[account(
        init,
        payer = payer,
        space = ROUND_ACCOUNT_SIZE,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub round: Account<'info, Round>,

    pub system_program: Program<'info, System>,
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

    /// CHECK: Round PDA to delegate
    #[account(mut, del)]
    pub round: AccountInfo<'info>,
}

#[commit]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct UndelegateTableCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
}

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
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64, bet_amount: u64)]
pub struct PlaceBetCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct DealCardsCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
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
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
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

    #[account(mut)]
    pub table: Account<'info, BaccaratTable>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct TriggerDealerDrawCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table.table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CallbackDealerDrawCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub round: Account<'info, Round>,

    #[account(mut)]
    pub table: Account<'info, BaccaratTable>,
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
    )]
    pub round: Account<'info, Round>,
}

#[derive(Accounts)]
#[instruction(_table_id: u64)]
pub struct FinishGameCtx<'info> {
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
pub struct SettleTableCtx<'info> {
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

    #[account(
        mut,
        seeds = [b"baccarat_round", table.table_id.to_le_bytes().as_ref()],
        bump = round.bump,
        close = payer,
    )]
    pub round: Account<'info, Round>,
}

// ---------------------------------------------------------------------------
// PER (Private Ephemeral Rollups) Contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct CreatePermissionCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        seeds = [b"baccarat_table", table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        seeds = [b"baccarat_round", table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,

    /// CHECK: Permission PDA for table, validated by Permission Program CPI
    #[account(mut)]
    pub permission_table: AccountInfo<'info>,

    /// CHECK: Permission PDA for round, validated by Permission Program CPI
    #[account(mut)]
    pub permission_round: AccountInfo<'info>,

    /// CHECK: MagicBlock Permission Program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: AccountInfo<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct DelegatePerCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,

    /// CHECK: Permission PDA for table
    #[account(mut)]
    pub permission_table: AccountInfo<'info>,

    /// CHECK: Permission PDA for round
    #[account(mut)]
    pub permission_round: AccountInfo<'info>,

    /// CHECK: Delegation buffer for table
    #[account(mut)]
    pub buffer_table: AccountInfo<'info>,

    /// CHECK: Delegation record for table
    #[account(mut)]
    pub delegation_record_table: AccountInfo<'info>,

    /// CHECK: Delegation metadata for table
    #[account(mut)]
    pub delegation_metadata_table: AccountInfo<'info>,

    /// CHECK: Delegation buffer for round
    #[account(mut)]
    pub buffer_round: AccountInfo<'info>,

    /// CHECK: Delegation record for round
    #[account(mut)]
    pub delegation_record_round: AccountInfo<'info>,

    /// CHECK: Delegation metadata for round
    #[account(mut)]
    pub delegation_metadata_round: AccountInfo<'info>,

    /// CHECK: MagicBlock Permission Program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: AccountInfo<'info>,

    /// CHECK: Baccarat program (self) as owner_program
    #[account(address = crate::ID)]
    pub owner_program: AccountInfo<'info>,

    /// CHECK: MagicBlock Delegation Program
    pub delegation_program: AccountInfo<'info>,

    /// CHECK: TEE validator
    pub validator: AccountInfo<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(table_id: u64)]
pub struct UndelegatePerCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"baccarat_table", table_id.to_le_bytes().as_ref()],
        bump = table.bump,
    )]
    pub table: Account<'info, BaccaratTable>,

    #[account(
        mut,
        seeds = [b"baccarat_round", table_id.to_le_bytes().as_ref()],
        bump = round.bump,
    )]
    pub round: Account<'info, Round>,

    /// CHECK: Permission PDA for table
    #[account(mut)]
    pub permission_table: AccountInfo<'info>,

    /// CHECK: Permission PDA for round
    #[account(mut)]
    pub permission_round: AccountInfo<'info>,

    /// CHECK: MagicBlock Permission Program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: AccountInfo<'info>,

    /// CHECK: MagicBlock Magic Program
    pub magic_program: AccountInfo<'info>,

    /// CHECK: MagicBlock Magic Context
    #[account(mut)]
    pub magic_context: AccountInfo<'info>,
}

#[derive(Accounts)]
#[instruction(table_id: u64, table_bump: u8, round_bump: u8)]
pub struct ClosePermissionsCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// CHECK: Table PDA (may already be closed)
    pub table: AccountInfo<'info>,

    /// CHECK: Round PDA (may already be closed)
    pub round: AccountInfo<'info>,

    /// CHECK: Permission PDA for table
    #[account(mut)]
    pub permission_table: AccountInfo<'info>,

    /// CHECK: Permission PDA for round
    #[account(mut)]
    pub permission_round: AccountInfo<'info>,

    /// CHECK: MagicBlock Permission Program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: AccountInfo<'info>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum BaccaratError {
    #[msg("Invalid max players — must be 1–7")]
    InvalidMaxPlayers,
    #[msg("Buy-in must be greater than zero")]
    InvalidBuyIn,
    #[msg("Bet amount must be greater than zero")]
    InvalidBetAmount,
    #[msg("Bet cannot exceed the pot")]
    BetExceedsPot,
    #[msg("Player has already placed a bet")]
    AlreadyBet,
    #[msg("Not all players have placed bets")]
    NotAllBet,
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
    #[msg("Game is not finished yet")]
    GameNotFinished,
    #[msg("Player is not a member of this table")]
    NotAPlayer,
    #[msg("Player has already been settled")]
    AlreadySettled,
    #[msg("Not all players have been settled yet")]
    NotAllSettled,
}
