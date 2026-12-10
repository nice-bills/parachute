//! Parachute: a 7-day price floor for any Solana token.
//!
//! A buyer pays a premium in USDC for cover on a token they hold. If the token's
//! settlement price is below the floor at expiry, the vault pays the fall from the
//! floor down to the limit, pro rata to the cover. Quotes and settlement prices are
//! computed off chain from CoinGecko data and signed by the oracle key; this program
//! checks each signature with the native Ed25519 program before it moves any money.
//!
//! Payout (a put spread on q = cover / s0 tokens):
//!   payout = cover * clamp(floor - settle, 0, floor - limit) / s0
//! so the most a policy can ever pay is cover * (floor - limit) / s0, and that amount
//! is reserved in the vault the moment the policy is sold.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as ix_sysvar;

/// The native Ed25519 signature-verify program.
pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP");

pub const QUOTE_TAG: &[u8; 16] = b"PARACHUTE_QUOTE1";
pub const SETTLE_TAG: &[u8; 16] = b"PARACHUTE_SETTL1";
/// A quote message is 16 + 8 + 32 + 32 + 8 + 8 + 16*3 + 8*3 = 176 bytes.
pub const QUOTE_LEN: usize = 176;
/// A settle message is 16 + 32 + 32 + 16 + 8 = 104 bytes.
pub const SETTLE_LEN: usize = 104;

#[program]
pub mod parachute {
    use super::*;

    /// Create the vault. `max_util_bps` caps reserved cover as a share of the vault.
    pub fn initialize(ctx: Context<Initialize>, oracle: Pubkey, max_util_bps: u16) -> Result<()> {
        require!(max_util_bps > 0 && max_util_bps <= 10_000, ParachuteError::BadParam);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.oracle = oracle;
        c.usdc_mint = ctx.accounts.usdc_mint.key();
        c.vault = ctx.accounts.vault.key();
        c.total_shares = 0;
        c.reserved = 0;
        c.max_util_bps = max_util_bps;
        c.policies_sold = 0;
        c.premiums_earned = 0;
        c.claims_paid = 0;
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// Admin can rotate the oracle key (e.g. after moving the signer).
    pub fn set_oracle(ctx: Context<AdminOnly>, oracle: Pubkey) -> Result<()> {
        ctx.accounts.config.oracle = oracle;
        Ok(())
    }

    /// Add USDC to the vault and receive shares at the current vault value.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, ParachuteError::BadParam);
        let nav = ctx.accounts.vault.amount;
        let c = &mut ctx.accounts.config;
        let shares = if c.total_shares == 0 || nav == 0 {
            amount
        } else {
            mul_div_u64(amount, c.total_shares, nav)?
        };
        require!(shares > 0, ParachuteError::BadParam);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.depositor_usdc.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.depositor.to_account_info(),
                },
            ),
            amount,
        )?;
        c.total_shares = c.total_shares.checked_add(shares).ok_or(ParachuteError::Math)?;
        let lp = &mut ctx.accounts.lp;
        lp.owner = ctx.accounts.depositor.key();
        lp.shares = lp.shares.checked_add(shares).ok_or(ParachuteError::Math)?;
        lp.bump = ctx.bumps.lp;
        emit!(Deposited { owner: lp.owner, amount, shares });
        Ok(())
    }

    /// Burn shares for USDC. Only capital not reserved for open policies can leave.
    pub fn withdraw(ctx: Context<Withdraw>, shares: u64) -> Result<()> {
        require!(shares > 0 && shares <= ctx.accounts.lp.shares, ParachuteError::BadParam);
        let nav = ctx.accounts.vault.amount;
        let c = &mut ctx.accounts.config;
        let amount = mul_div_u64(shares, nav, c.total_shares)?;
        let free = nav.checked_sub(c.reserved).ok_or(ParachuteError::Math)?;
        require!(amount <= free, ParachuteError::CapitalLocked);
        let seeds: &[&[u8]] = &[b"config", &[c.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.owner_usdc.to_account_info(),
                    authority: c.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        c.total_shares -= shares;
        ctx.accounts.lp.shares -= shares;
        emit!(Withdrawn { owner: ctx.accounts.owner.key(), amount, shares });
        Ok(())
    }

    /// Buy a policy with a quote the oracle signed. The transaction must carry an
    /// Ed25519 instruction, placed right before this one, over the exact quote bytes.
    pub fn buy_policy(ctx: Context<BuyPolicy>, q: Quote) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(now <= q.valid_until, ParachuteError::QuoteExpired);
        require!(q.buyer == ctx.accounts.buyer.key(), ParachuteError::WrongBuyer);
        require!(q.covered_mint == ctx.accounts.covered_mint.key(), ParachuteError::WrongMint);
        require!(q.expiry > now && q.start <= now + 60, ParachuteError::BadParam);
        require!(q.s0 > 0 && q.floor < q.s0 && q.limit < q.floor, ParachuteError::BadParam);
        require!(q.cover > 0 && q.premium > 0, ParachuteError::BadParam);

        let msg = q.to_bytes();
        let c = &ctx.accounts.config;
        verify_ed25519_prev(&ctx.accounts.ix_sysvar, &c.oracle, &msg)?;

        let max_payout = max_payout(q.cover, q.s0, q.floor, q.limit)?;
        let nav_after = ctx
            .accounts
            .vault
            .amount
            .checked_add(q.premium)
            .ok_or(ParachuteError::Math)?;
        let reserved_after = c.reserved.checked_add(max_payout).ok_or(ParachuteError::Math)?;
        require!(reserved_after <= nav_after, ParachuteError::VaultFull);
        require!(
            (reserved_after as u128) * 10_000 <= (nav_after as u128) * (c.max_util_bps as u128),
            ParachuteError::VaultFull
        );

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.buyer_usdc.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            q.premium,
        )?;

        let c = &mut ctx.accounts.config;
        c.reserved = reserved_after;
        c.policies_sold += 1;
        c.premiums_earned = c.premiums_earned.saturating_add(q.premium);

        let p = &mut ctx.accounts.policy;
        p.policy_id = q.policy_id;
        p.owner = q.buyer;
        p.covered_mint = q.covered_mint;
        p.cover = q.cover;
        p.premium = q.premium;
        p.s0 = q.s0;
        p.floor = q.floor;
        p.limit = q.limit;
        p.start = q.start;
        p.expiry = q.expiry;
        p.max_payout = max_payout;
        p.status = PolicyStatus::Open as u8;
        p.settle_price = 0;
        p.payout = 0;
        p.bump = ctx.bumps.policy;
        emit!(PolicySold {
            policy: p.key(),
            owner: p.owner,
            covered_mint: p.covered_mint,
            cover: p.cover,
            premium: p.premium,
            max_payout,
            expiry: p.expiry,
        });
        Ok(())
    }

    /// Settle an expired policy with an oracle-signed settlement price. Anyone can
    /// send this; any payout goes to the policy owner's USDC account.
    pub fn settle_policy(ctx: Context<SettlePolicy>, settle_price: u128) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.policy;
        require!(p.status == PolicyStatus::Open as u8, ParachuteError::AlreadySettled);
        require!(now >= p.expiry, ParachuteError::NotExpired);
        let msg = settle_bytes(&p.key(), &p.covered_mint, settle_price, p.expiry);
        verify_ed25519_prev(&ctx.accounts.ix_sysvar, &ctx.accounts.config.oracle, &msg)?;

        let payout = payout_for(p.cover, p.s0, p.floor, p.limit, settle_price)?;
        let max_payout = p.max_payout;
        require!(payout <= max_payout, ParachuteError::Math);

        if payout > 0 {
            let bump = ctx.accounts.config.bump;
            let seeds: &[&[u8]] = &[b"config", &[bump]];
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.vault.to_account_info(),
                        to: ctx.accounts.owner_usdc.to_account_info(),
                        authority: ctx.accounts.config.to_account_info(),
                    },
                    &[seeds],
                ),
                payout,
            )?;
        }
        let c = &mut ctx.accounts.config;
        c.reserved = c.reserved.checked_sub(max_payout).ok_or(ParachuteError::Math)?;
        c.claims_paid = c.claims_paid.saturating_add(payout);
        let p = &mut ctx.accounts.policy;
        p.status = if payout > 0 { PolicyStatus::PaidOut as u8 } else { PolicyStatus::Expired as u8 };
        p.settle_price = settle_price;
        p.payout = payout;
        emit!(PolicySettled { policy: p.key(), settle_price, payout });
        Ok(())
    }

    /// Publish the cost to insure a token, so any program can read it onchain.
    /// rates_bps and p_any_bps hold six entries: 1-day then 7-day, each for the
    /// 10-40%, 20-60% and 30-80% layers. A rate of 0 means Parachute refuses cover.
    pub fn publish_index(
        ctx: Context<PublishIndex>,
        mint: Pubkey,
        price: u128,
        rates_bps: [u16; 6],
        p_any_bps: [u16; 6],
    ) -> Result<()> {
        require!(price > 0, ParachuteError::BadParam);
        for r in rates_bps.iter().chain(p_any_bps.iter()) {
            require!(*r <= 10_000, ParachuteError::BadParam);
        }
        let ix = &mut ctx.accounts.index;
        ix.mint = mint;
        ix.price = price;
        ix.rates_bps = rates_bps;
        ix.p_any_bps = p_any_bps;
        ix.updated_at = Clock::get()?.unix_timestamp;
        ix.bump = ctx.bumps.index;
        emit!(IndexPublished { mint, price, rates_bps, updated_at: ix.updated_at });
        Ok(())
    }
}

// ---------- math ----------

pub fn mul_div_u64(a: u64, b: u64, d: u64) -> Result<u64> {
    require!(d > 0, ParachuteError::Math);
    let r = (a as u128) * (b as u128) / (d as u128);
    u64::try_from(r).map_err(|_| error!(ParachuteError::Math))
}

pub fn max_payout(cover: u64, s0: u128, floor: u128, limit: u128) -> Result<u64> {
    let span = floor.checked_sub(limit).ok_or(ParachuteError::Math)?;
    mul_div_u128(cover as u128, span, s0)
}

pub fn payout_for(cover: u64, s0: u128, floor: u128, limit: u128, settle: u128) -> Result<u64> {
    if settle >= floor {
        return Ok(0);
    }
    let drop = floor - settle;
    let span = floor.checked_sub(limit).ok_or(ParachuteError::Math)?;
    let fall = if drop > span { span } else { drop };
    mul_div_u128(cover as u128, fall, s0)
}

fn mul_div_u128(a: u128, b: u128, d: u128) -> Result<u64> {
    require!(d > 0, ParachuteError::Math);
    // Prices are 1e18-scaled, so a*b can overflow u128; split b to stay exact enough.
    let q = b / d;
    let r = b % d;
    let whole = a.checked_mul(q).ok_or(ParachuteError::Math)?;
    // a < 2^64 and r < d; scale down r and d together if needed to avoid overflow.
    let (mut rr, mut dd) = (r, d);
    while rr > (u128::MAX / a.max(1)) {
        rr >>= 1;
        dd >>= 1;
    }
    let frac = if dd == 0 { 0 } else { a * rr / dd };
    let total = whole.checked_add(frac).ok_or(ParachuteError::Math)?;
    u64::try_from(total).map_err(|_| error!(ParachuteError::Math))
}

// ---------- signed messages ----------

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq)]
pub struct Quote {
    pub policy_id: u64,
    pub buyer: Pubkey,
    pub covered_mint: Pubkey,
    /// Cover in USDC base units (6 decimals).
    pub cover: u64,
    /// Premium in USDC base units.
    pub premium: u64,
    /// Spot, floor and limit prices in USD, scaled by 1e18.
    pub s0: u128,
    pub floor: u128,
    pub limit: u128,
    pub start: i64,
    pub expiry: i64,
    pub valid_until: i64,
}

impl Quote {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut v = Vec::with_capacity(QUOTE_LEN);
        v.extend_from_slice(QUOTE_TAG);
        v.extend_from_slice(&self.policy_id.to_le_bytes());
        v.extend_from_slice(self.buyer.as_ref());
        v.extend_from_slice(self.covered_mint.as_ref());
        v.extend_from_slice(&self.cover.to_le_bytes());
        v.extend_from_slice(&self.premium.to_le_bytes());
        v.extend_from_slice(&self.s0.to_le_bytes());
        v.extend_from_slice(&self.floor.to_le_bytes());
        v.extend_from_slice(&self.limit.to_le_bytes());
        v.extend_from_slice(&self.start.to_le_bytes());
        v.extend_from_slice(&self.expiry.to_le_bytes());
        v.extend_from_slice(&self.valid_until.to_le_bytes());
        v
    }
}

pub fn settle_bytes(policy: &Pubkey, mint: &Pubkey, price: u128, expiry: i64) -> Vec<u8> {
    let mut v = Vec::with_capacity(SETTLE_LEN);
    v.extend_from_slice(SETTLE_TAG);
    v.extend_from_slice(policy.as_ref());
    v.extend_from_slice(mint.as_ref());
    v.extend_from_slice(&price.to_le_bytes());
    v.extend_from_slice(&expiry.to_le_bytes());
    v
}

/// Check that the instruction right before this one is a native Ed25519 verify of
/// `msg` by `signer`, with all data inside that instruction.
fn verify_ed25519_prev(ix_acc: &AccountInfo, signer: &Pubkey, msg: &[u8]) -> Result<()> {
    let cur = ix_sysvar::load_current_index_checked(ix_acc)?;
    require!(cur > 0, ParachuteError::MissingSignature);
    let ix = ix_sysvar::load_instruction_at_checked((cur - 1) as usize, ix_acc)?;
    require!(ix.program_id == ED25519_PROGRAM_ID, ParachuteError::MissingSignature);
    let d = &ix.data;
    require!(d.len() >= 16 && d[0] == 1, ParachuteError::BadSignature);
    let rd = |o: usize| u16::from_le_bytes([d[o], d[o + 1]]);
    let (sig_off, sig_ix, pk_off, pk_ix, msg_off, msg_len, msg_ix) =
        (rd(2), rd(4), rd(6), rd(8), rd(10), rd(12), rd(14));
    let this = u16::MAX;
    require!(sig_ix == this && pk_ix == this && msg_ix == this, ParachuteError::BadSignature);
    let (pk_off, msg_off, msg_len, sig_off) =
        (pk_off as usize, msg_off as usize, msg_len as usize, sig_off as usize);
    require!(d.len() >= sig_off + 64, ParachuteError::BadSignature);
    require!(d.len() >= pk_off + 32 && d.len() >= msg_off + msg_len, ParachuteError::BadSignature);
    require!(&d[pk_off..pk_off + 32] == signer.as_ref(), ParachuteError::WrongOracle);
    require!(&d[msg_off..msg_off + msg_len] == msg, ParachuteError::BadSignature);
    Ok(())
}

// ---------- accounts ----------

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub oracle: Pubkey,
    pub usdc_mint: Pubkey,
    pub vault: Pubkey,
    pub total_shares: u64,
    pub reserved: u64,
    pub max_util_bps: u16,
    pub policies_sold: u64,
    pub premiums_earned: u64,
    pub claims_paid: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct LpPosition {
    pub owner: Pubkey,
    pub shares: u64,
    pub bump: u8,
}

#[repr(u8)]
pub enum PolicyStatus {
    Open = 0,
    Expired = 1,
    PaidOut = 2,
}

#[account]
#[derive(InitSpace)]
pub struct Policy {
    pub policy_id: u64,
    pub owner: Pubkey,
    pub covered_mint: Pubkey,
    pub cover: u64,
    pub premium: u64,
    pub s0: u128,
    pub floor: u128,
    pub limit: u128,
    pub start: i64,
    pub expiry: i64,
    pub max_payout: u64,
    pub status: u8,
    pub settle_price: u128,
    pub payout: u64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        init, payer = admin, seeds = [b"vault"], bump,
        token::mint = usdc_mint, token::authority = config
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub depositor: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = depositor)]
    pub depositor_usdc: Account<'info, TokenAccount>,
    #[account(
        init_if_needed, payer = depositor, space = 8 + LpPosition::INIT_SPACE,
        seeds = [b"lp", depositor.key().as_ref()], bump
    )]
    pub lp: Account<'info, LpPosition>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"lp", owner.key().as_ref()], bump = lp.bump, has_one = owner)]
    pub lp: Account<'info, LpPosition>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(q: Quote)]
pub struct BuyPolicy<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = buyer)]
    pub buyer_usdc: Account<'info, TokenAccount>,
    /// CHECK: only its address is used; it must match the signed quote.
    pub covered_mint: UncheckedAccount<'info>,
    #[account(
        init, payer = buyer, space = 8 + Policy::INIT_SPACE,
        seeds = [b"policy", q.policy_id.to_le_bytes().as_ref()], bump
    )]
    pub policy: Account<'info, Policy>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = ix_sysvar::ID)]
    pub ix_sysvar: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettlePolicy<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"policy", policy.policy_id.to_le_bytes().as_ref()], bump = policy.bump)]
    pub policy: Account<'info, Policy>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = policy.owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = ix_sysvar::ID)]
    pub ix_sysvar: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct ProtectionIndex {
    pub mint: Pubkey,
    /// spot price used, scaled 1e18
    pub price: u128,
    pub rates_bps: [u16; 6],
    pub p_any_bps: [u16; 6],
    pub updated_at: i64,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(mint: Pubkey)]
pub struct PublishIndex<'info> {
    #[account(mut, address = config.oracle @ ParachuteError::WrongOracle)]
    pub oracle: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init_if_needed,
        payer = oracle,
        space = 8 + ProtectionIndex::INIT_SPACE,
        seeds = [b"index", mint.as_ref()],
        bump
    )]
    pub index: Account<'info, ProtectionIndex>,
    pub system_program: Program<'info, System>,
}

// ---------- events and errors ----------

#[event]
pub struct IndexPublished {
    pub mint: Pubkey,
    pub price: u128,
    pub rates_bps: [u16; 6],
    pub updated_at: i64,
}

#[event]
pub struct Deposited {
    pub owner: Pubkey,
    pub amount: u64,
    pub shares: u64,
}
#[event]
pub struct Withdrawn {
    pub owner: Pubkey,
    pub amount: u64,
    pub shares: u64,
}
#[event]
pub struct PolicySold {
    pub policy: Pubkey,
    pub owner: Pubkey,
    pub covered_mint: Pubkey,
    pub cover: u64,
    pub premium: u64,
    pub max_payout: u64,
    pub expiry: i64,
}
#[event]
pub struct PolicySettled {
    pub policy: Pubkey,
    pub settle_price: u128,
    pub payout: u64,
}

#[error_code]
pub enum ParachuteError {
    #[msg("Bad parameter")]
    BadParam,
    #[msg("Math overflow")]
    Math,
    #[msg("Quote has expired; ask for a new one")]
    QuoteExpired,
    #[msg("Quote was made for another wallet")]
    WrongBuyer,
    #[msg("Quote was made for another token")]
    WrongMint,
    #[msg("No Ed25519 signature instruction before this one")]
    MissingSignature,
    #[msg("Signature does not cover this exact message")]
    BadSignature,
    #[msg("Signed by a key that is not the oracle")]
    WrongOracle,
    #[msg("Vault cannot reserve this much cover")]
    VaultFull,
    #[msg("Capital is reserved for open policies")]
    CapitalLocked,
    #[msg("Policy is already settled")]
    AlreadySettled,
    #[msg("Policy has not expired yet")]
    NotExpired,
}

#[cfg(test)]
mod tests {
    use super::*;
    const E18: u128 = 1_000_000_000_000_000_000;

    #[test]
    fn payout_math() {
        // $100 cover on a token at $1.00, floor $0.80, limit $0.40.
        let (cover, s0, f, l) = (100_000_000u64, E18, 8 * E18 / 10, 4 * E18 / 10);
        assert_eq!(max_payout(cover, s0, f, l).unwrap(), 40_000_000);
        assert_eq!(payout_for(cover, s0, f, l, 9 * E18 / 10).unwrap(), 0);
        assert_eq!(payout_for(cover, s0, f, l, 7 * E18 / 10).unwrap(), 10_000_000);
        assert_eq!(payout_for(cover, s0, f, l, 0).unwrap(), 40_000_000);
    }

    #[test]
    fn tiny_prices() {
        // A memecoin at $0.00000123 still prices exactly.
        let s0 = 1_230_000_000_000u128; // 1.23e-6 * 1e18
        let f = s0 * 7 / 10;
        let l = s0 * 3 / 10;
        assert_eq!(max_payout(50_000_000, s0, f, l).unwrap(), 20_000_000);
        assert_eq!(payout_for(50_000_000, s0, f, l, s0 / 2).unwrap(), 10_000_000);
    }

    #[test]
    fn quote_len() {
        let q = Quote {
            policy_id: 1, buyer: Pubkey::default(), covered_mint: Pubkey::default(),
            cover: 1, premium: 1, s0: 3, floor: 2, limit: 1, start: 0, expiry: 1, valid_until: 1,
        };
        assert_eq!(q.to_bytes().len(), QUOTE_LEN);
        assert_eq!(settle_bytes(&Pubkey::default(), &Pubkey::default(), 1, 1).len(), SETTLE_LEN);
    }
}
