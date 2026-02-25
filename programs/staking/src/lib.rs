#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    self, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("ASaoMWWwqzWd8K3GN3vff54QxA4xo8tgVi2zuHCqzEBH");

const CONFIG_SIZE: usize = 8  // discriminator
    + 32  // admin
    + 32  // lock_mint
    + 1   // bump
    + 1;  // lock_mint_bump

const USER_STAKE_SIZE: usize = 8   // discriminator
    + 32  // user
    + 8   // lock_amount
    + 4   // lock_duration (hours)
    + 8   // locked_until (unix timestamp)
    + 8   // credited_amount
    + 1   // withdrawn
    + 1;  // bump

/// Credit multiplier: 1.0x at 1hr, scaling linearly to 1.5x at 72hr.
/// Formula: 1.0 + (lock_hours - 1) / 71 * 0.5
/// Returns credits in same base units as lock_amount.
fn calculate_credits(lock_amount: u64, lock_hours: u32) -> u64 {
    // Clamp to [1, 72]
    let hours = lock_hours.max(1).min(72) as u64;
    // multiplier_bps = 10000 + (hours - 1) * 5000 / 71
    // This gives 10000 (1.0x) at 1hr, 15000 (1.5x) at 72hr
    let multiplier_bps = 10_000u64 + (hours - 1) * 5_000 / 71;
    lock_amount
        .checked_mul(multiplier_bps)
        .unwrap()
        .checked_div(10_000)
        .unwrap()
}

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod staking {
    use super::*;

    /// Initialize the staking program. Creates the $LOCK mint (Token-2022)
    /// and the $LOCK vault. Called once by admin.
    pub fn initialize(ctx: Context<Initialize>, lock_token_decimals: u8) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.lock_mint = ctx.accounts.lock_mint.key();
        config.bump = ctx.bumps.config;
        config.lock_mint_bump = ctx.bumps.lock_mint;

        msg!(
            "Staking initialized. $LOCK mint: {}",
            ctx.accounts.lock_mint.key()
        );
        Ok(())
    }

    /// Mint $LOCK tokens to any wallet (devnet faucet). Permissionless.
    pub fn faucet_mint(ctx: Context<FaucetMintCtx>, amount: u64) -> Result<()> {
        require!(amount > 0, StakingError::ZeroAmount);
        require!(amount <= 1_000_000_000_000, StakingError::FaucetLimitExceeded); // max 1000 $LOCK per call

        let signer_seeds: &[&[u8]] = &[b"config", &[ctx.accounts.config.bump]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.lock_mint.to_account_info(),
                    to: ctx.accounts.recipient_token_account.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[signer_seeds],
            ),
            amount,
        )?;

        msg!("Faucet: minted {} $LOCK to {}", amount, ctx.accounts.recipient_token_account.key());
        Ok(())
    }

    /// Stake $LOCK with a lock-up period (1–72 hours).
    /// Transfers $LOCK to vault. Credits are calculated off-chain based on
    /// lock_amount, lock_hours, and the multiplier formula.
    pub fn stake_lock(ctx: Context<StakeLockCtx>, amount: u64, lock_hours: u32, _stake_id: u64) -> Result<()> {
        require!(amount > 0, StakingError::ZeroAmount);
        require!(lock_hours >= 1 && lock_hours <= 72, StakingError::InvalidLockDuration);

        // Transfer $LOCK from user to vault
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.user_lock_account.to_account_info(),
                    to: ctx.accounts.lock_vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                    mint: ctx.accounts.lock_mint.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.lock_mint.decimals,
        )?;

        let clock = Clock::get()?;
        let locked_until = clock
            .unix_timestamp
            .checked_add((lock_hours as i64) * 3600)
            .unwrap();
        let credited_amount = calculate_credits(amount, lock_hours);

        let stake = &mut ctx.accounts.user_stake;
        stake.user = ctx.accounts.user.key();
        stake.lock_amount = amount;
        stake.lock_duration = lock_hours;
        stake.locked_until = locked_until;
        stake.credited_amount = credited_amount;
        stake.withdrawn = false;
        stake.bump = ctx.bumps.user_stake;

        msg!(
            "Staked {} $LOCK for {}h (credits: {}, unlock: {})",
            amount,
            lock_hours,
            credited_amount,
            locked_until
        );
        Ok(())
    }

    /// Unstake $LOCK after the lock-up period expires.
    /// Returns $LOCK from vault to user. Marks stake as withdrawn.
    pub fn unstake_lock(ctx: Context<UnstakeLockCtx>) -> Result<()> {
        let stake = &ctx.accounts.user_stake;
        require!(!stake.withdrawn, StakingError::AlreadyWithdrawn);

        let clock = Clock::get()?;
        require!(
            clock.unix_timestamp >= stake.locked_until,
            StakingError::LockNotExpired
        );

        let amount = stake.lock_amount;

        // Transfer $LOCK from vault back to user
        let signer_seeds: &[&[u8]] = &[b"config", &[ctx.accounts.config.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.lock_vault.to_account_info(),
                    to: ctx.accounts.user_lock_account.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                    mint: ctx.accounts.lock_mint.to_account_info(),
                },
                &[signer_seeds],
            ),
            amount,
            ctx.accounts.lock_mint.decimals,
        )?;

        // Mark as withdrawn
        let stake = &mut ctx.accounts.user_stake;
        stake.withdrawn = true;

        msg!("Unstaked {} $LOCK for {}", amount, stake.user);
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Account state
// ---------------------------------------------------------------------------

#[account]
pub struct Config {
    pub admin: Pubkey,
    pub lock_mint: Pubkey,
    pub bump: u8,
    pub lock_mint_bump: u8,
}

#[account]
pub struct UserStake {
    pub user: Pubkey,
    pub lock_amount: u64,
    pub lock_duration: u32,     // hours
    pub locked_until: i64,      // unix timestamp
    pub credited_amount: u64,   // credits granted (with multiplier)
    pub withdrawn: bool,
    pub bump: u8,
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(lock_token_decimals: u8)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        init,
        payer = admin,
        space = CONFIG_SIZE,
        seeds = [b"config"],
        bump,
    )]
    pub config: Account<'info, Config>,

    /// $LOCK token mint — created by this program (Token-2022)
    #[account(
        init,
        payer = admin,
        mint::decimals = lock_token_decimals,
        mint::authority = config,
        mint::token_program = token_program,
        seeds = [b"lock_mint"],
        bump,
    )]
    pub lock_mint: InterfaceAccount<'info, Mint>,

    /// $LOCK vault — holds staked $LOCK tokens, authority = config PDA
    #[account(
        init,
        payer = admin,
        token::mint = lock_mint,
        token::authority = config,
        token::token_program = token_program,
        seeds = [b"lock_vault"],
        bump,
    )]
    pub lock_vault: InterfaceAccount<'info, TokenAccount>,

    /// Token-2022 program for $LOCK
    pub token_program: Interface<'info, TokenInterface>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FaucetMintCtx<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        mut,
        constraint = lock_mint.key() == config.lock_mint,
    )]
    pub lock_mint: InterfaceAccount<'info, Mint>,

    /// Recipient's $LOCK token account (must already exist)
    #[account(
        mut,
        token::mint = lock_mint,
        token::token_program = token_program,
    )]
    pub recipient_token_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(amount: u64, lock_hours: u32, stake_id: u64)]
pub struct StakeLockCtx<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(constraint = lock_mint.key() == config.lock_mint)]
    pub lock_mint: InterfaceAccount<'info, Mint>,

    /// User's $LOCK token account
    #[account(
        mut,
        token::mint = lock_mint,
        token::authority = user,
        token::token_program = token_program,
    )]
    pub user_lock_account: InterfaceAccount<'info, TokenAccount>,

    /// $LOCK vault
    #[account(
        mut,
        token::mint = lock_mint,
        token::authority = config,
        token::token_program = token_program,
        seeds = [b"lock_vault"],
        bump,
    )]
    pub lock_vault: InterfaceAccount<'info, TokenAccount>,

    /// Per-user stake PDA — seeds: ["stake", user, stake_id]
    /// Client generates a unique stake_id (e.g. Date.now()) for each stake.
    #[account(
        init,
        payer = user,
        space = USER_STAKE_SIZE,
        seeds = [b"stake", user.key().as_ref(), &stake_id.to_le_bytes()],
        bump,
    )]
    pub user_stake: Account<'info, UserStake>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UnstakeLockCtx<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(constraint = lock_mint.key() == config.lock_mint)]
    pub lock_mint: InterfaceAccount<'info, Mint>,

    /// User's $LOCK token account
    #[account(
        mut,
        token::mint = lock_mint,
        token::token_program = token_program,
    )]
    pub user_lock_account: InterfaceAccount<'info, TokenAccount>,

    /// $LOCK vault
    #[account(
        mut,
        token::mint = lock_mint,
        token::authority = config,
        token::token_program = token_program,
        seeds = [b"lock_vault"],
        bump,
    )]
    pub lock_vault: InterfaceAccount<'info, TokenAccount>,

    /// The user's stake PDA
    #[account(
        mut,
        constraint = user_stake.user == user.key(),
        constraint = !user_stake.withdrawn,
    )]
    pub user_stake: Account<'info, UserStake>,

    pub token_program: Interface<'info, TokenInterface>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum StakingError {
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Lock duration must be 1–72 hours")]
    InvalidLockDuration,
    #[msg("Lock-up period has not expired yet")]
    LockNotExpired,
    #[msg("Stake has already been withdrawn")]
    AlreadyWithdrawn,
    #[msg("Faucet limit: max 1000 $LOCK per call")]
    FaucetLimitExceeded,
}
