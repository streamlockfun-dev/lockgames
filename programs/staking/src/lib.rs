#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    self, Burn, CloseAccount, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("ASaoMWWwqzWd8K3GN3vff54QxA4xo8tgVi2zuHCqzEBH");

const CONFIG_SIZE: usize = 8  // discriminator
    + 32  // admin
    + 32  // lock_mint
    + 32  // game_mint
    + 1   // bump
    + 1;  // game_mint_bump

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod staking {
    use super::*;

    /// Initialize the staking program. Creates the $GAME mint (Token-2022)
    /// and the $LOCK vault. Called once by admin.
    pub fn initialize(ctx: Context<Initialize>, game_token_decimals: u8) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.lock_mint = ctx.accounts.lock_mint.key();
        config.game_mint = ctx.accounts.game_mint.key();
        config.bump = ctx.bumps.config;
        config.game_mint_bump = ctx.bumps.game_mint;

        msg!(
            "Staking initialized. $GAME mint: {}",
            ctx.accounts.game_mint.key()
        );
        Ok(())
    }

    /// Convert $LOCK to $GAME 1:1. Transfers $LOCK to vault, mints $GAME to user.
    pub fn convert_lock_to_game(ctx: Context<ConvertLockToGame>, amount: u64) -> Result<()> {
        require!(amount > 0, StakingError::ZeroAmount);

        // Transfer $LOCK from user to vault
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.lock_token_program.to_account_info(),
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

        // Mint $GAME to user (1:1)
        let signer_seeds: &[&[u8]] = &[b"config", &[ctx.accounts.config.bump]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.game_token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.game_mint.to_account_info(),
                    to: ctx.accounts.user_game_account.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[signer_seeds],
            ),
            amount,
        )?;

        msg!(
            "Converted {} $LOCK to $GAME for {}",
            amount,
            ctx.accounts.user.key()
        );
        Ok(())
    }

    /// Convert $GAME back to $LOCK 1:1. Burns $GAME, returns $LOCK from vault.
    pub fn convert_game_to_lock(ctx: Context<ConvertGameToLock>, amount: u64) -> Result<()> {
        require!(amount > 0, StakingError::ZeroAmount);
        require!(
            ctx.accounts.lock_vault.amount >= amount,
            StakingError::InsufficientVault
        );

        // Burn $GAME from user
        token_interface::burn(
            CpiContext::new(
                ctx.accounts.game_token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.game_mint.to_account_info(),
                    from: ctx.accounts.user_game_account.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )?;

        // Transfer $LOCK from vault to user
        let signer_seeds: &[&[u8]] = &[b"config", &[ctx.accounts.config.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.lock_token_program.to_account_info(),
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

        msg!(
            "Converted {} $GAME to $LOCK for {}",
            amount,
            ctx.accounts.user.key()
        );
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
    pub game_mint: Pubkey,
    pub bump: u8,
    pub game_mint_bump: u8,
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(game_token_decimals: u8)]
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

    /// The $LOCK token mint (already exists)
    pub lock_mint: InterfaceAccount<'info, Mint>,

    /// $GAME token mint — created by this program (Token-2022)
    #[account(
        init,
        payer = admin,
        mint::decimals = game_token_decimals,
        mint::authority = config,
        mint::token_program = game_token_program,
        seeds = [b"game_mint"],
        bump,
    )]
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// $LOCK vault — holds deposited $LOCK tokens, authority = config PDA
    #[account(
        init,
        payer = admin,
        token::mint = lock_mint,
        token::authority = config,
        token::token_program = lock_token_program,
        seeds = [b"lock_vault"],
        bump,
    )]
    pub lock_vault: InterfaceAccount<'info, TokenAccount>,

    /// Token program for $LOCK (Token or Token-2022)
    pub lock_token_program: Interface<'info, TokenInterface>,

    /// Token-2022 program for $GAME
    pub game_token_program: Interface<'info, TokenInterface>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ConvertLockToGame<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, Config>,

    #[account(constraint = lock_mint.key() == config.lock_mint)]
    pub lock_mint: InterfaceAccount<'info, Mint>,

    #[account(
        mut,
        constraint = game_mint.key() == config.game_mint,
    )]
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// User's $LOCK token account
    #[account(
        mut,
        token::mint = lock_mint,
        token::authority = user,
        token::token_program = lock_token_program,
    )]
    pub user_lock_account: InterfaceAccount<'info, TokenAccount>,

    /// User's $GAME token account
    #[account(
        mut,
        token::mint = game_mint,
        token::token_program = game_token_program,
    )]
    pub user_game_account: InterfaceAccount<'info, TokenAccount>,

    /// $LOCK vault
    #[account(
        mut,
        token::mint = lock_mint,
        token::authority = config,
        token::token_program = lock_token_program,
        seeds = [b"lock_vault"],
        bump,
    )]
    pub lock_vault: InterfaceAccount<'info, TokenAccount>,

    pub lock_token_program: Interface<'info, TokenInterface>,
    pub game_token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct ConvertGameToLock<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, Config>,

    #[account(constraint = lock_mint.key() == config.lock_mint)]
    pub lock_mint: InterfaceAccount<'info, Mint>,

    #[account(
        mut,
        constraint = game_mint.key() == config.game_mint,
    )]
    pub game_mint: InterfaceAccount<'info, Mint>,

    /// User's $LOCK token account
    #[account(
        mut,
        token::mint = lock_mint,
        token::token_program = lock_token_program,
    )]
    pub user_lock_account: InterfaceAccount<'info, TokenAccount>,

    /// User's $GAME token account
    #[account(
        mut,
        token::mint = game_mint,
        token::authority = user,
        token::token_program = game_token_program,
    )]
    pub user_game_account: InterfaceAccount<'info, TokenAccount>,

    /// $LOCK vault
    #[account(
        mut,
        token::mint = lock_mint,
        token::authority = config,
        token::token_program = lock_token_program,
        seeds = [b"lock_vault"],
        bump,
    )]
    pub lock_vault: InterfaceAccount<'info, TokenAccount>,

    pub lock_token_program: Interface<'info, TokenInterface>,
    pub game_token_program: Interface<'info, TokenInterface>,
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum StakingError {
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Insufficient $LOCK in vault for conversion")]
    InsufficientVault,
}
