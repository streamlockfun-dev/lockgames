#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use ephemeral_vrf_sdk::anchor::vrf;
use ephemeral_vrf_sdk::instructions::{
    create_request_randomness_ix, RequestRandomnessParams,
};
use ephemeral_vrf_sdk::types::SerializableAccountMeta;

declare_id!("EGcSm7UMv723722XWjQNekyqnBkzSAfwnKCMmnib7zvH");

const TICKET_PRICE_LAMPORTS: u64 = 10_000_000; // 0.01 SOL
const POOL_BPS: u64 = 7000;   // 70%
const TREASURY_BPS: u64 = 2000; // 20%
const RESERVE_BPS: u64 = 1000;  // 10%
const BPS_DENOM: u64 = 10_000;
const CLAIM_WINDOW_SECONDS: i64 = 72 * 60 * 60; // 72 hours
const MAX_NUMBER: u8 = 49;
const MAIN_COUNT: usize = 6;
const TOTAL_PICKS: usize = 7; // 6 main + 1 bonus

const DRAW_STATE_SIZE: usize = 8  // discriminator
    + 8   // draw_id
    + 8   // draw_timestamp
    + 8   // ticket_count
    + 8   // prize_pool
    + 1 + 7 // Option<[u8;7]> winning_numbers
    + 1   // state (DrawPhase)
    + 1;  // bump

const TICKET_SIZE: usize = 8  // discriminator
    + 8   // draw_id
    + 32  // owner
    + 6   // numbers [u8;6]
    + 1   // claimed
    + 1;  // bump

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod lottery {
    use super::*;

    /// Creates a new draw. Permissionless. Timestamp must be in the future.
    pub fn initialize_draw(
        ctx: Context<InitializeDrawCtx>,
        draw_id: u64,
        draw_timestamp: i64,
    ) -> Result<()> {
        let clock = Clock::get()?;
        require!(
            draw_timestamp > clock.unix_timestamp,
            LotteryError::TimestampNotInFuture
        );

        let draw = &mut ctx.accounts.draw_state;
        draw.draw_id = draw_id;
        draw.draw_timestamp = draw_timestamp;
        draw.ticket_count = 0;
        draw.prize_pool = 0;
        draw.winning_numbers = None;
        draw.state = DrawPhase::Open;
        draw.bump = ctx.bumps.draw_state;

        msg!("Draw {} initialized, scheduled at {}", draw_id, draw_timestamp);
        Ok(())
    }

    /// Buys a ticket. Validates numbers, splits payment, creates Ticket PDA.
    pub fn buy_ticket(
        ctx: Context<BuyTicketCtx>,
        draw_id: u64,
        numbers: [u8; 6],
    ) -> Result<()> {
        let draw = &mut ctx.accounts.draw_state;
        require!(draw.state == DrawPhase::Open, LotteryError::DrawNotOpen);
        require!(draw.draw_id == draw_id, LotteryError::DrawIdMismatch);

        // Validate numbers: sorted, unique, 1-49
        for i in 0..MAIN_COUNT {
            require!(
                numbers[i] >= 1 && numbers[i] <= MAX_NUMBER,
                LotteryError::NumberOutOfRange
            );
            if i > 0 {
                require!(
                    numbers[i] > numbers[i - 1],
                    LotteryError::NumbersNotSortedUnique
                );
            }
        }

        // Split ticket price
        let pool_amount = TICKET_PRICE_LAMPORTS
            .checked_mul(POOL_BPS)
            .unwrap()
            .checked_div(BPS_DENOM)
            .unwrap();
        let treasury_amount = TICKET_PRICE_LAMPORTS
            .checked_mul(TREASURY_BPS)
            .unwrap()
            .checked_div(BPS_DENOM)
            .unwrap();
        let reserve_amount = TICKET_PRICE_LAMPORTS
            .checked_mul(RESERVE_BPS)
            .unwrap()
            .checked_div(BPS_DENOM)
            .unwrap();

        // Transfer to pool vault
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.payer.to_account_info(),
                    to: ctx.accounts.pool_vault.to_account_info(),
                },
            ),
            pool_amount,
        )?;

        // Transfer to treasury
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.payer.to_account_info(),
                    to: ctx.accounts.treasury.to_account_info(),
                },
            ),
            treasury_amount,
        )?;

        // Transfer to reserve
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.payer.to_account_info(),
                    to: ctx.accounts.reserve.to_account_info(),
                },
            ),
            reserve_amount,
        )?;

        // Update draw state
        draw.prize_pool = draw.prize_pool.checked_add(pool_amount).unwrap();
        let ticket_index = draw.ticket_count;
        draw.ticket_count = draw.ticket_count.checked_add(1).unwrap();

        // Init ticket
        let ticket = &mut ctx.accounts.ticket;
        ticket.draw_id = draw_id;
        ticket.owner = ctx.accounts.payer.key();
        ticket.numbers = numbers;
        ticket.claimed = false;
        ticket.bump = ctx.bumps.ticket;

        msg!(
            "Ticket #{} bought for draw {} by {}",
            ticket_index,
            draw_id,
            ctx.accounts.payer.key()
        );
        Ok(())
    }

    /// Triggers the draw. Permissionless after draw_timestamp. Requests VRF.
    pub fn trigger_draw(ctx: Context<TriggerDrawCtx>, draw_id: u64) -> Result<()> {
        let draw = &mut ctx.accounts.draw_state;
        require!(draw.state == DrawPhase::Open, LotteryError::DrawNotOpen);
        require!(draw.draw_id == draw_id, LotteryError::DrawIdMismatch);

        let clock = Clock::get()?;
        require!(
            clock.unix_timestamp >= draw.draw_timestamp,
            LotteryError::DrawTimeNotReached
        );

        draw.state = DrawPhase::Drawing;

        let draw_key = ctx.accounts.draw_state.key();
        let payer_key = ctx.accounts.payer.key();
        let queue_key = ctx.accounts.oracle_queue.key();

        // VRF seed
        let seed = vrf_seed(draw_id);
        let ix = create_request_randomness_ix(RequestRandomnessParams {
            payer: payer_key,
            oracle_queue: queue_key,
            callback_program_id: ID,
            callback_discriminator: crate::instruction::CallbackDraw::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![SerializableAccountMeta {
                pubkey: draw_key,
                is_signer: false,
                is_writable: true,
            }]),
            ..Default::default()
        });
        ctx.accounts
            .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

        msg!("Draw {} triggered, awaiting VRF", draw_id);
        Ok(())
    }

    /// VRF callback. Derives 7 unique winning numbers via Fisher-Yates partial shuffle.
    pub fn callback_draw(
        ctx: Context<CallbackDrawCtx>,
        randomness: [u8; 32],
    ) -> Result<()> {
        let draw = &mut ctx.accounts.draw_state;

        // Fisher-Yates partial shuffle: pick 7 from [1..49]
        let mut pool: [u8; 49] = [0u8; 49];
        for i in 0..49u8 {
            pool[i as usize] = i + 1;
        }

        let mut picks = [0u8; TOTAL_PICKS];
        let mut remaining = 49usize;

        for i in 0..TOTAL_PICKS {
            // Use 2 bytes of randomness per pick
            let r0 = randomness[i * 2] as usize;
            let r1 = randomness[i * 2 + 1] as usize;
            let rand_val = (r0 << 8) | r1;
            let idx = rand_val % remaining;

            picks[i] = pool[idx];
            // Swap-remove
            pool[idx] = pool[remaining - 1];
            remaining -= 1;
        }

        // Sort first 6 as main numbers, 7th is bonus
        let mut main_nums = [picks[0], picks[1], picks[2], picks[3], picks[4], picks[5]];
        main_nums.sort();

        let winning: [u8; 7] = [
            main_nums[0],
            main_nums[1],
            main_nums[2],
            main_nums[3],
            main_nums[4],
            main_nums[5],
            picks[6], // bonus
        ];

        draw.winning_numbers = Some(winning);
        draw.state = DrawPhase::Claiming;

        msg!(
            "Draw {} result: {:?} + bonus {}",
            draw.draw_id,
            &winning[..6],
            winning[6]
        );
        Ok(())
    }

    /// Claims a prize for a winning ticket. Matches numbers on-chain,
    /// determines prize group, transfers from pool vault. Closes ticket to reclaim rent.
    pub fn claim_prize(
        ctx: Context<ClaimPrizeCtx>,
        draw_id: u64,
        ticket_index: u64,
    ) -> Result<()> {
        let draw = &ctx.accounts.draw_state;
        require!(draw.state == DrawPhase::Claiming, LotteryError::DrawNotClaimable);
        require!(draw.draw_id == draw_id, LotteryError::DrawIdMismatch);

        let ticket = &ctx.accounts.ticket;
        require!(!ticket.claimed, LotteryError::AlreadyClaimed);
        require!(
            ticket.owner == ctx.accounts.payer.key(),
            LotteryError::NotTicketOwner
        );

        let winning = draw
            .winning_numbers
            .ok_or(LotteryError::NoWinningNumbers)?;

        // Count main number matches
        let main_winning = &winning[..6];
        let bonus = winning[6];
        let mut main_matches: u8 = 0;
        for &n in ticket.numbers.iter() {
            if main_winning.contains(&n) {
                main_matches += 1;
            }
        }
        let has_bonus = ticket.numbers.contains(&bonus);

        // Determine prize group (1 = best)
        let prize_group = match (main_matches, has_bonus) {
            (6, _) => 1,        // Jackpot: 6 main
            (5, true) => 2,     // 5 main + bonus
            (5, false) => 3,    // 5 main
            (4, _) => 4,        // 4 main
            (3, _) => 5,        // 3 main
            (2, true) => 6,     // 2 main + bonus
            (2, false) => 7,    // 2 main
            _ => 0,             // No prize
        };

        require!(prize_group > 0, LotteryError::NoPrize);

        // Calculate prize amount
        let pool_vault_lamports = ctx.accounts.pool_vault.lamports();
        let prize_amount = calculate_prize(prize_group, draw.prize_pool, pool_vault_lamports);
        require!(prize_amount > 0, LotteryError::NoPrize);

        // Transfer from pool vault to winner
        let pool_bump = ctx.bumps.pool_vault;
        let pool_seeds: &[&[u8]] = &[b"pool", &[pool_bump]];

        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.pool_vault.to_account_info(),
                    to: ctx.accounts.payer.to_account_info(),
                },
                &[pool_seeds],
            ),
            prize_amount,
        )?;

        // Mark claimed (need mutable borrow after immutable draw reference is done)
        ctx.accounts.ticket.claimed = true;

        msg!(
            "Prize claimed: group {}, {} lamports for ticket {} in draw {}",
            prize_group,
            prize_amount,
            ticket_index,
            draw_id
        );
        Ok(())
    }

    /// Closes a draw after the 72h claim window. Sweeps remaining pool to reserve.
    pub fn close_draw(ctx: Context<CloseDrawCtx>, draw_id: u64) -> Result<()> {
        let draw = &mut ctx.accounts.draw_state;
        require!(
            draw.state == DrawPhase::Claiming,
            LotteryError::DrawNotClaimable
        );
        require!(draw.draw_id == draw_id, LotteryError::DrawIdMismatch);

        let clock = Clock::get()?;
        let claim_deadline = draw
            .draw_timestamp
            .checked_add(CLAIM_WINDOW_SECONDS)
            .unwrap();
        require!(
            clock.unix_timestamp >= claim_deadline,
            LotteryError::ClaimWindowNotExpired
        );

        // Sweep remaining pool vault to reserve
        // Note: pool vault is shared across draws, so we only sweep this draw's prize_pool
        let sweep_amount = draw.prize_pool.min(
            ctx.accounts
                .pool_vault
                .lamports()
                .saturating_sub(890_880), // keep rent-exempt minimum
        );

        if sweep_amount > 0 {
            let pool_bump = ctx.bumps.pool_vault;
            let pool_seeds: &[&[u8]] = &[b"pool", &[pool_bump]];

            system_program::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.pool_vault.to_account_info(),
                        to: ctx.accounts.reserve.to_account_info(),
                    },
                    &[pool_seeds],
                ),
                sweep_amount,
            )?;
        }

        draw.state = DrawPhase::Closed;
        draw.prize_pool = 0;

        msg!("Draw {} closed, swept {} to reserve", draw_id, sweep_amount);
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn vrf_seed(draw_id: u64) -> [u8; 32] {
    let mut seed = [0u8; 32];
    seed[..8].copy_from_slice(&draw_id.to_le_bytes());
    seed[8..15].copy_from_slice(b"lottery");
    seed
}

/// Returns prize in lamports for a given prize group.
/// Groups 1-4: percentage of draw's prize_pool.
/// Groups 5-7: fixed amounts.
/// Capped at available pool vault balance.
fn calculate_prize(group: u8, prize_pool: u64, vault_balance: u64) -> u64 {
    let raw = match group {
        1 => prize_pool.checked_mul(3800).unwrap().checked_div(10_000).unwrap(), // 38%
        2 => prize_pool.checked_mul(800).unwrap().checked_div(10_000).unwrap(),  // 8%
        3 => prize_pool.checked_mul(550).unwrap().checked_div(10_000).unwrap(),  // 5.5%
        4 => prize_pool.checked_mul(300).unwrap().checked_div(10_000).unwrap(),  // 3%
        5 => 10_000_000,  // 0.01 SOL
        6 => 5_000_000,   // 0.005 SOL
        7 => 3_000_000,   // 0.003 SOL
        _ => 0,
    };
    raw.min(vault_balance)
}

// ---------------------------------------------------------------------------
// Account state
// ---------------------------------------------------------------------------

#[account]
pub struct DrawState {
    pub draw_id: u64,
    pub draw_timestamp: i64,
    pub ticket_count: u64,
    pub prize_pool: u64,
    pub winning_numbers: Option<[u8; 7]>,
    pub state: DrawPhase,
    pub bump: u8,
}

#[account]
pub struct Ticket {
    pub draw_id: u64,
    pub owner: Pubkey,
    pub numbers: [u8; 6],
    pub claimed: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum DrawPhase {
    Open,
    Drawing,
    Claiming,
    Closed,
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(draw_id: u64, draw_timestamp: i64)]
pub struct InitializeDrawCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        init,
        payer = payer,
        space = DRAW_STATE_SIZE,
        seeds = [b"draw", draw_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub draw_state: Account<'info, DrawState>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(draw_id: u64, numbers: [u8; 6])]
pub struct BuyTicketCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"draw", draw_state.draw_id.to_le_bytes().as_ref()],
        bump = draw_state.bump,
    )]
    pub draw_state: Account<'info, DrawState>,

    #[account(
        init,
        payer = payer,
        space = TICKET_SIZE,
        seeds = [
            b"ticket",
            draw_id.to_le_bytes().as_ref(),
            draw_state.ticket_count.to_le_bytes().as_ref(),
        ],
        bump,
    )]
    pub ticket: Account<'info, Ticket>,

    /// CHECK: Pool vault PDA — holds prize pool SOL
    #[account(
        mut,
        seeds = [b"pool"],
        bump,
    )]
    pub pool_vault: SystemAccount<'info>,

    /// CHECK: Treasury PDA
    #[account(
        mut,
        seeds = [b"treasury"],
        bump,
    )]
    pub treasury: SystemAccount<'info>,

    /// CHECK: Reserve PDA
    #[account(
        mut,
        seeds = [b"reserve"],
        bump,
    )]
    pub reserve: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[vrf]
#[derive(Accounts)]
#[instruction(draw_id: u64)]
pub struct TriggerDrawCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"draw", draw_state.draw_id.to_le_bytes().as_ref()],
        bump = draw_state.bump,
    )]
    pub draw_state: Account<'info, DrawState>,

    /// CHECK: Oracle queue for VRF
    #[account(mut)]
    pub oracle_queue: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct CallbackDrawCtx<'info> {
    #[account(address = ephemeral_vrf_sdk::consts::VRF_PROGRAM_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,

    #[account(mut)]
    pub draw_state: Account<'info, DrawState>,
}

#[derive(Accounts)]
#[instruction(draw_id: u64, ticket_index: u64)]
pub struct ClaimPrizeCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        seeds = [b"draw", draw_state.draw_id.to_le_bytes().as_ref()],
        bump = draw_state.bump,
    )]
    pub draw_state: Account<'info, DrawState>,

    #[account(
        mut,
        seeds = [
            b"ticket",
            draw_id.to_le_bytes().as_ref(),
            ticket_index.to_le_bytes().as_ref(),
        ],
        bump = ticket.bump,
        close = payer,
    )]
    pub ticket: Account<'info, Ticket>,

    /// CHECK: Pool vault PDA — source of prize funds
    #[account(
        mut,
        seeds = [b"pool"],
        bump,
    )]
    pub pool_vault: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(draw_id: u64)]
pub struct CloseDrawCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [b"draw", draw_state.draw_id.to_le_bytes().as_ref()],
        bump = draw_state.bump,
    )]
    pub draw_state: Account<'info, DrawState>,

    /// CHECK: Pool vault PDA
    #[account(
        mut,
        seeds = [b"pool"],
        bump,
    )]
    pub pool_vault: SystemAccount<'info>,

    /// CHECK: Reserve PDA — receives swept funds
    #[account(
        mut,
        seeds = [b"reserve"],
        bump,
    )]
    pub reserve: SystemAccount<'info>,

    pub system_program: Program<'info, System>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum LotteryError {
    #[msg("Draw timestamp must be in the future")]
    TimestampNotInFuture,
    #[msg("Draw is not in Open state")]
    DrawNotOpen,
    #[msg("Draw ID mismatch")]
    DrawIdMismatch,
    #[msg("Numbers must be between 1 and 49")]
    NumberOutOfRange,
    #[msg("Numbers must be sorted in ascending order and unique")]
    NumbersNotSortedUnique,
    #[msg("Draw time has not been reached yet")]
    DrawTimeNotReached,
    #[msg("Draw is not in Claiming state")]
    DrawNotClaimable,
    #[msg("Ticket has already been claimed")]
    AlreadyClaimed,
    #[msg("Only the ticket owner can claim")]
    NotTicketOwner,
    #[msg("No winning numbers set")]
    NoWinningNumbers,
    #[msg("Ticket does not qualify for any prize")]
    NoPrize,
    #[msg("Claim window has not expired yet")]
    ClaimWindowNotExpired,
}
