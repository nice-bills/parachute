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
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_2022::{self, spl_token_2022, Token2022};
use anchor_spl::token_interface::{
    token_metadata_initialize, Mint as IMint, TokenAccount as ITokenAccount, TokenMetadataInitialize,
};

declare_id!("4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP");

pub const QUOTE_TAG: &[u8; 16] = b"PARACHUTE_QUOTE1";
pub const SETTLE_TAG: &[u8; 16] = b"PARACHUTE_SETTL1";
pub const SALE_TAG: &[u8; 16] = b"PARACHUTE_SELL01";
pub const LOAN_TAG: &[u8; 16] = b"PARACHUTE_LOAN01";
/// A loan message is 16 + 8 + 32 + 32 + 8 + 8 + 8 + 16 + 8 + 8 = 144 bytes.
pub const LOAN_LEN: usize = 144;
/// A borrower can repay up to a day after the loan's end before the vault keeps the collateral.
pub const GRACE_SECS: i64 = 86_400;
/// A quote message is 16 + 8 + 32 + 32 + 8 + 8 + 16*3 + 8*3 = 176 bytes.
pub const QUOTE_LEN: usize = 176;
/// A settle message is 16 + 32 + 32 + 16 + 8 = 104 bytes.
pub const SETTLE_LEN: usize = 104;
/// A sell-back message is 16 + 32 + 32 + 8 + 16 + 8 = 112 bytes.
pub const SALE_LEN: usize = 112;
/// Where a cover token's name, picture and terms are served from.
pub const COVER_URI: &str = "https://getparachute.onrender.com/api/cover/";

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
        // The vault is worth its USDC plus what borrowers owe it.
        let nav = ctx.accounts.vault.amount.checked_add(ctx.accounts.book.lent).ok_or(ParachuteError::Math)?;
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
        let held = ctx.accounts.vault.amount;
        let nav = held.checked_add(ctx.accounts.book.lent).ok_or(ParachuteError::Math)?;
        let c = &mut ctx.accounts.config;
        let amount = mul_div_u64(shares, nav, c.total_shares)?;
        // Only USDC in the vault and not reserved for open cover can leave; money on loan can't.
        let free = held.checked_sub(c.reserved).ok_or(ParachuteError::Math)?;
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
        // The payout goes to the cover's owner: the buyer, or, once the cover is a token,
        // whoever holds that one token now.
        let pay_to = ctx.accounts.owner_usdc.owner;
        if p.owner == cover_mint_of(&p.key()) {
            let holder = ctx.remaining_accounts.first().ok_or(error!(ParachuteError::WrongBuyer))?;
            require_keys_eq!(holder_of(holder, &p.owner)?, pay_to, ParachuteError::WrongBuyer);
        } else {
            require_keys_eq!(pay_to, p.owner, ParachuteError::WrongBuyer);
        }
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

    /// Sell an open policy back to the vault before it ends, at a price the oracle signed
    /// from the token's price now. Only the owner can sell, only once, and never for more
    /// than the policy could ever pay. The cover ends and its reserve is freed.
    pub fn sell_back(ctx: Context<SellBack>, price: u64, spot: u128, valid_until: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.policy;
        require!(p.status == PolicyStatus::Open as u8, ParachuteError::AlreadySettled);
        if p.owner != ctx.accounts.owner.key() {
            // A tokenized cover: the seller must hold its one token.
            require_keys_eq!(p.owner, cover_mint_of(&p.key()), ParachuteError::WrongBuyer);
            let holder = ctx.remaining_accounts.first().ok_or(error!(ParachuteError::WrongBuyer))?;
            require_keys_eq!(holder_of(holder, &p.owner)?, ctx.accounts.owner.key(), ParachuteError::WrongBuyer);
        }
        require!(now < p.expiry, ParachuteError::PolicyEnded);
        require!(now <= valid_until, ParachuteError::QuoteExpired);
        let msg = sale_bytes(&p.key(), &p.owner, price, spot, valid_until);
        verify_ed25519_prev(&ctx.accounts.ix_sysvar, &ctx.accounts.config.oracle, &msg)?;
        let max_payout = p.max_payout;
        require!(price <= max_payout, ParachuteError::BadParam);

        if price > 0 {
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
                price,
            )?;
        }
        let c = &mut ctx.accounts.config;
        c.reserved = c.reserved.checked_sub(max_payout).ok_or(ParachuteError::Math)?;
        c.claims_paid = c.claims_paid.saturating_add(price);
        let p = &mut ctx.accounts.policy;
        p.status = PolicyStatus::SoldBack as u8;
        p.settle_price = spot;
        p.payout = price;
        emit!(PolicySoldBack { policy: p.key(), owner: ctx.accounts.owner.key(), price, spot });
        Ok(())
    }

    /// Admin, once: create the loan book that tracks USDC out on loan.
    pub fn init_book(ctx: Context<InitBook>) -> Result<()> {
        let b = &mut ctx.accounts.book;
        b.lent = 0;
        b.opened = 0;
        b.repaid = 0;
        b.defaulted = 0;
        b.bump = ctx.bumps.book;
        Ok(())
    }

    /// Borrow USDC against a token, with no liquidation. The collateral goes into escrow and the
    /// borrower gets the principal less an up-front fee, at terms the oracle signed. However far the
    /// token falls, nothing is sold: repay by the end to get the collateral back, or walk away and
    /// keep the USDC while the vault keeps the collateral. The fee is the price of that choice.
    pub fn open_loan(ctx: Context<OpenLoan>, l: LoanQuote) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(now <= l.valid_until, ParachuteError::QuoteExpired);
        require!(l.borrower == ctx.accounts.borrower.key(), ParachuteError::WrongBuyer);
        require!(l.collateral_mint == ctx.accounts.collateral_mint.key(), ParachuteError::WrongMint);
        require!(l.expiry > now && l.collateral_amount > 0, ParachuteError::BadParam);
        require!(l.fee > 0 && l.fee < l.principal, ParachuteError::BadParam);
        let msg = l.to_bytes();
        verify_ed25519_prev(&ctx.accounts.ix_sysvar, &ctx.accounts.config.oracle, &msg)?;

        let net = l.principal - l.fee;
        let c = &ctx.accounts.config;
        let held_after = ctx.accounts.vault.amount.checked_sub(net).ok_or(ParachuteError::VaultFull)?;
        let lent_after = ctx.accounts.book.lent.checked_add(l.principal).ok_or(ParachuteError::Math)?;
        // Open cover stays fully reserved in the vault, and cover plus loans stay under the cap.
        require!(c.reserved <= held_after, ParachuteError::VaultFull);
        let at_risk = (c.reserved as u128) + (lent_after as u128);
        let nav_after = (held_after as u128) + (lent_after as u128);
        require!(at_risk * 10_000 <= nav_after * (c.max_util_bps as u128), ParachuteError::VaultFull);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.borrower_collateral.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.borrower.to_account_info(),
                },
            ),
            l.collateral_amount,
        )?;
        let bump = c.bump;
        let seeds: &[&[u8]] = &[b"config", &[bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.borrower_usdc.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            net,
        )?;
        let c = &mut ctx.accounts.config;
        c.premiums_earned = c.premiums_earned.saturating_add(l.fee);
        let b = &mut ctx.accounts.book;
        b.lent = lent_after;
        b.opened += 1;
        let loan = &mut ctx.accounts.loan;
        loan.loan_id = l.loan_id;
        loan.borrower = l.borrower;
        loan.collateral_mint = l.collateral_mint;
        loan.collateral_amount = l.collateral_amount;
        loan.principal = l.principal;
        loan.fee = l.fee;
        loan.strike = l.strike;
        loan.start = now;
        loan.expiry = l.expiry;
        loan.status = LoanStatus::Open as u8;
        loan.bump = ctx.bumps.loan;
        loan.escrow_bump = ctx.bumps.escrow;
        emit!(LoanOpened { loan: loan.key(), borrower: loan.borrower, collateral_mint: loan.collateral_mint, principal: loan.principal, fee: loan.fee, expiry: loan.expiry });
        Ok(())
    }

    /// Pay the principal back and take the collateral home. Open until a day after the end.
    pub fn repay_loan(ctx: Context<RepayLoan>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let loan = &ctx.accounts.loan;
        require!(loan.status == LoanStatus::Open as u8, ParachuteError::AlreadySettled);
        require!(loan.borrower == ctx.accounts.borrower.key(), ParachuteError::WrongBuyer);
        require!(now <= loan.expiry + GRACE_SECS, ParachuteError::PolicyEnded);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.borrower_usdc.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.borrower.to_account_info(),
                },
            ),
            loan.principal,
        )?;
        let bump = ctx.accounts.config.bump;
        let seeds: &[&[u8]] = &[b"config", &[bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.escrow.to_account_info(),
                    to: ctx.accounts.borrower_collateral.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            loan.collateral_amount,
        )?;
        let b = &mut ctx.accounts.book;
        b.lent = b.lent.checked_sub(loan.principal).ok_or(ParachuteError::Math)?;
        b.repaid += 1;
        let loan = &mut ctx.accounts.loan;
        loan.status = LoanStatus::Repaid as u8;
        emit!(LoanClosed { loan: loan.key(), repaid: true });
        Ok(())
    }

    /// After the end and the grace day, anyone can close an unpaid loan. The collateral stays in
    /// its escrow, owned by the vault, and the principal is written off the book.
    pub fn close_unpaid_loan(ctx: Context<CloseUnpaidLoan>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let loan = &ctx.accounts.loan;
        require!(loan.status == LoanStatus::Open as u8, ParachuteError::AlreadySettled);
        require!(now > loan.expiry + GRACE_SECS, ParachuteError::NotExpired);
        let b = &mut ctx.accounts.book;
        b.lent = b.lent.checked_sub(loan.principal).ok_or(ParachuteError::Math)?;
        b.defaulted += 1;
        let c = &mut ctx.accounts.config;
        c.claims_paid = c.claims_paid.saturating_add(loan.principal);
        let loan = &mut ctx.accounts.loan;
        loan.status = LoanStatus::Kept as u8;
        emit!(LoanClosed { loan: loan.key(), repaid: false });
        Ok(())
    }

    /// Turn an open cover into a token. Whoever holds that one token owns the cover from
    /// then on: they get any payout and can sell it back, and they can send or sell the
    /// token like any other. The program gives up the right to mint more, so there is one.
    pub fn tokenize_policy(ctx: Context<TokenizePolicy>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.policy;
        require!(p.status == PolicyStatus::Open as u8, ParachuteError::AlreadySettled);
        require!(p.owner == ctx.accounts.owner.key(), ParachuteError::WrongBuyer);
        require!(now < p.expiry, ParachuteError::PolicyEnded);
        let policy_key = p.key();
        let name = format!("Parachute cover #{}", p.policy_id % 1_000_000);
        let symbol = String::from("COVER");
        let uri = format!("{}{}", COVER_URI, policy_key);

        // Pay rent for the name and link the token program adds to the mint.
        let mint_ai = ctx.accounts.cover_mint.to_account_info();
        let extra = 4 + 32 + 32 + (4 + name.len()) + (4 + symbol.len()) + (4 + uri.len()) + 4;
        let need = Rent::get()?.minimum_balance(mint_ai.data_len() + extra);
        let have = mint_ai.lamports();
        if need > have {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer { from: ctx.accounts.owner.to_account_info(), to: mint_ai.clone() },
                ),
                need - have,
            )?;
        }
        let bump = ctx.accounts.config.bump;
        let seeds: &[&[u8]] = &[b"config", &[bump]];
        let t22 = ctx.accounts.token_2022.to_account_info();
        let cfg = ctx.accounts.config.to_account_info();
        token_metadata_initialize(
            CpiContext::new_with_signer(
                t22.clone(),
                TokenMetadataInitialize {
                    program_id: t22.clone(),
                    metadata: mint_ai.clone(),
                    update_authority: cfg.clone(),
                    mint_authority: cfg.clone(),
                    mint: mint_ai.clone(),
                },
                &[seeds],
            ),
            name,
            symbol,
            uri,
        )?;
        token_2022::mint_to(
            CpiContext::new_with_signer(
                t22.clone(),
                token_2022::MintTo { mint: mint_ai.clone(), to: ctx.accounts.owner_cover.to_account_info(), authority: cfg.clone() },
                &[seeds],
            ),
            1,
        )?;
        token_2022::set_authority(
            CpiContext::new_with_signer(
                t22,
                token_2022::SetAuthority { current_authority: cfg, account_or_mint: mint_ai },
                &[seeds],
            ),
            spl_token_2022::instruction::AuthorityType::MintTokens,
            None,
        )?;
        let mint = ctx.accounts.cover_mint.key();
        ctx.accounts.policy.owner = mint;
        emit!(PolicyTokenized { policy: policy_key, mint, holder: ctx.accounts.owner.key() });
        Ok(())
    }

    /// Offer a cover token for sale at a USDC price. The token stays in the seller's wallet;
    /// the listing may move that one token, and only to a buyer who pays the price.
    pub fn list_cover(ctx: Context<ListCover>, price: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.policy;
        require!(price > 0, ParachuteError::BadParam);
        require!(p.status == PolicyStatus::Open as u8, ParachuteError::AlreadySettled);
        require!(now < p.expiry, ParachuteError::PolicyEnded);
        require!(ctx.accounts.seller_cover.amount == 1, ParachuteError::WrongBuyer);
        token_2022::approve(
            CpiContext::new(
                ctx.accounts.token_2022.to_account_info(),
                token_2022::Approve {
                    to: ctx.accounts.seller_cover.to_account_info(),
                    delegate: ctx.accounts.listing.to_account_info(),
                    authority: ctx.accounts.seller.to_account_info(),
                },
            ),
            1,
        )?;
        let l = &mut ctx.accounts.listing;
        l.seller = ctx.accounts.seller.key();
        l.policy = p.key();
        l.cover_mint = ctx.accounts.cover_mint.key();
        l.price = price;
        l.listed_at = now;
        l.bump = ctx.bumps.listing;
        emit!(CoverListed { policy: l.policy, seller: l.seller, price });
        Ok(())
    }

    /// Buy a listed cover token: the buyer's USDC goes to the seller and the token to the
    /// buyer, in one step, while the cover is still open. `max_price` guards the buyer.
    pub fn buy_cover(ctx: Context<BuyCover>, max_price: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let l = &ctx.accounts.listing;
        let p = &ctx.accounts.policy;
        require!(l.price <= max_price, ParachuteError::BadParam);
        require!(p.status == PolicyStatus::Open as u8, ParachuteError::AlreadySettled);
        require!(now < p.expiry, ParachuteError::PolicyEnded);
        let price = l.price;
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.buyer_usdc.to_account_info(),
                    to: ctx.accounts.seller_usdc.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            price,
        )?;
        let mint = l.cover_mint;
        let seller = l.seller;
        let bump = l.bump;
        let seeds: &[&[u8]] = &[b"listing", mint.as_ref(), seller.as_ref(), &[bump]];
        token_2022::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_2022.to_account_info(),
                token_2022::TransferChecked {
                    from: ctx.accounts.seller_cover.to_account_info(),
                    mint: ctx.accounts.cover_mint.to_account_info(),
                    to: ctx.accounts.buyer_cover.to_account_info(),
                    authority: ctx.accounts.listing.to_account_info(),
                },
                &[seeds],
            ),
            1,
            0,
        )?;
        emit!(CoverBought { policy: p.key(), seller, buyer: ctx.accounts.buyer.key(), price });
        Ok(())
    }

    /// Start a cover that renews itself. The owner puts a budget in the plan's own USDC
    /// account once. Each period a fresh oracle quote buys the next cover from that budget,
    /// on the terms fixed here (token, cover, floor, length) and never above `max_premium`.
    /// Anyone may send the renewal, so the owner doesn't have to come back.
    pub fn create_plan(
        ctx: Context<CreatePlan>,
        plan_id: u64,
        cover: u64,
        floor_bps: u16,
        tenor_days: u16,
        max_premium: u64,
        budget: u64,
    ) -> Result<()> {
        require!(cover > 0 && max_premium > 0, ParachuteError::BadParam);
        require!((5_000..=9_900).contains(&floor_bps), ParachuteError::BadParam);
        require!((1..=30).contains(&tenor_days), ParachuteError::BadParam);
        require!(budget >= max_premium, ParachuteError::BadParam);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.owner_usdc.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            budget,
        )?;
        let pl = &mut ctx.accounts.plan;
        pl.owner = ctx.accounts.owner.key();
        pl.plan_id = plan_id;
        pl.covered_mint = ctx.accounts.covered_mint.key();
        pl.cover = cover;
        pl.floor_bps = floor_bps;
        pl.tenor_secs = tenor_days as i64 * 86_400;
        pl.max_premium = max_premium;
        pl.budget = budget;
        pl.spent = 0;
        pl.periods = 0;
        pl.current_expiry = 0;
        pl.last_policy = Pubkey::default();
        pl.bump = ctx.bumps.plan;
        pl.escrow_bump = ctx.bumps.escrow;
        emit!(PlanStarted { plan: pl.key(), owner: pl.owner, covered_mint: pl.covered_mint, cover, max_premium, budget });
        Ok(())
    }

    /// Buy a plan's next cover once the last one has ended. The quote must be signed by
    /// the oracle for the plan's owner and match the plan's terms exactly; the premium
    /// comes out of the plan's budget, signed by the plan itself.
    pub fn renew_plan(ctx: Context<RenewPlan>, q: Quote) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pl = &ctx.accounts.plan;
        require!(now >= pl.current_expiry, ParachuteError::PlanNotDue);
        require!(q.buyer == pl.owner, ParachuteError::WrongBuyer);
        require!(q.covered_mint == pl.covered_mint, ParachuteError::WrongMint);
        require!(q.cover == pl.cover, ParachuteError::PlanTerms);
        require!(q.expiry.checked_sub(q.start) == Some(pl.tenor_secs), ParachuteError::PlanTerms);
        require!(q.premium <= pl.max_premium, ParachuteError::PlanTooDear);
        check_quote(&q, now)?;
        let got_bps = (q.floor.checked_mul(10_000).ok_or(ParachuteError::Math)? / q.s0) as i64;
        require!((got_bps - pl.floor_bps as i64).abs() <= 1, ParachuteError::PlanTerms);
        require!(ctx.accounts.escrow.amount >= q.premium, ParachuteError::PlanEmpty);

        let msg = q.to_bytes();
        verify_ed25519_prev(&ctx.accounts.ix_sysvar, &ctx.accounts.config.oracle, &msg)?;
        let max_payout = reserve_cover(&mut ctx.accounts.config, ctx.accounts.vault.amount, &q)?;

        let owner = pl.owner;
        let id = pl.plan_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"plan", owner.as_ref(), &id, &[pl.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.escrow.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.plan.to_account_info(),
                },
                &[seeds],
            ),
            q.premium,
        )?;

        let policy_key = ctx.accounts.policy.key();
        write_policy(&mut ctx.accounts.policy, &q, max_payout, ctx.bumps.policy);
        let pl = &mut ctx.accounts.plan;
        pl.current_expiry = q.expiry;
        pl.last_policy = policy_key;
        pl.periods = pl.periods.saturating_add(1);
        pl.spent = pl.spent.saturating_add(q.premium);
        emit!(PolicySold {
            policy: policy_key,
            owner,
            covered_mint: q.covered_mint,
            cover: q.cover,
            premium: q.premium,
            max_payout,
            expiry: q.expiry,
        });
        emit!(PlanRenewed { plan: pl.key(), policy: policy_key, premium: q.premium, period: pl.periods });
        Ok(())
    }

    /// Stop renewing. What is left of the budget goes back to the owner, and the plan's
    /// accounts close with their rent. A cover already running keeps running.
    pub fn stop_plan(ctx: Context<StopPlan>) -> Result<()> {
        let pl = &ctx.accounts.plan;
        let owner = pl.owner;
        let id = pl.plan_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"plan", owner.as_ref(), &id, &[pl.bump]];
        let left = ctx.accounts.escrow.amount;
        if left > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.escrow.to_account_info(),
                        to: ctx.accounts.owner_usdc.to_account_info(),
                        authority: ctx.accounts.plan.to_account_info(),
                    },
                    &[seeds],
                ),
                left,
            )?;
        }
        token::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            token::CloseAccount {
                account: ctx.accounts.escrow.to_account_info(),
                destination: ctx.accounts.owner.to_account_info(),
                authority: ctx.accounts.plan.to_account_info(),
            },
            &[seeds],
        ))?;
        emit!(PlanStopped { plan: ctx.accounts.plan.key(), owner, refunded: left, spent: ctx.accounts.plan.spent });
        Ok(())
    }

    /// A token's creator (or anyone) puts USDC aside so the token's buyers get a free floor.
    /// Each wallet can claim one cover of `cover_per_wallet` while the offer is open; the
    /// money stays locked until `open_days` have passed, then the rest can go back.
    pub fn create_backing(
        ctx: Context<CreateBacking>,
        backing_id: u64,
        cover_per_wallet: u64,
        floor_bps: u16,
        tenor_days: u16,
        max_premium: u64,
        open_days: u16,
        budget: u64,
    ) -> Result<()> {
        require!(cover_per_wallet > 0 && max_premium > 0, ParachuteError::BadParam);
        require!((5_000..=9_900).contains(&floor_bps), ParachuteError::BadParam);
        require!((1..=30).contains(&tenor_days), ParachuteError::BadParam);
        require!((1..=30).contains(&open_days), ParachuteError::BadParam);
        require!(budget >= max_premium, ParachuteError::BadParam);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.creator_usdc.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.creator.to_account_info(),
                },
            ),
            budget,
        )?;
        let b = &mut ctx.accounts.backing;
        b.creator = ctx.accounts.creator.key();
        b.backing_id = backing_id;
        b.covered_mint = ctx.accounts.covered_mint.key();
        b.cover_per_wallet = cover_per_wallet;
        b.floor_bps = floor_bps;
        b.tenor_secs = tenor_days as i64 * 86_400;
        b.max_premium = max_premium;
        b.ends_at = Clock::get()?.unix_timestamp + open_days as i64 * 86_400;
        b.budget = budget;
        b.spent = 0;
        b.claims = 0;
        b.bump = ctx.bumps.backing;
        b.escrow_bump = ctx.bumps.escrow;
        emit!(BackingStarted { backing: b.key(), creator: b.creator, covered_mint: b.covered_mint, cover_per_wallet, budget, ends_at: b.ends_at });
        Ok(())
    }

    /// Claim a free floor from a backing: one per wallet, while it is open. The quote is
    /// signed by the oracle for this wallet and must match the backing's terms; the
    /// premium comes out of the backing, signed by the backing itself.
    pub fn claim_backed_cover(ctx: Context<ClaimBackedCover>, q: Quote) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let b = &ctx.accounts.backing;
        require!(now < b.ends_at, ParachuteError::BackingClosed);
        require!(q.buyer == ctx.accounts.buyer.key(), ParachuteError::WrongBuyer);
        require!(q.covered_mint == b.covered_mint, ParachuteError::WrongMint);
        require!(q.cover == b.cover_per_wallet, ParachuteError::PlanTerms);
        require!(q.expiry.checked_sub(q.start) == Some(b.tenor_secs), ParachuteError::PlanTerms);
        require!(q.premium <= b.max_premium, ParachuteError::PlanTooDear);
        check_quote(&q, now)?;
        let got_bps = (q.floor.checked_mul(10_000).ok_or(ParachuteError::Math)? / q.s0) as i64;
        require!((got_bps - b.floor_bps as i64).abs() <= 1, ParachuteError::PlanTerms);
        require!(ctx.accounts.escrow.amount >= q.premium, ParachuteError::BackingEmpty);

        let msg = q.to_bytes();
        verify_ed25519_prev(&ctx.accounts.ix_sysvar, &ctx.accounts.config.oracle, &msg)?;
        let max_payout = reserve_cover(&mut ctx.accounts.config, ctx.accounts.vault.amount, &q)?;

        let creator = b.creator;
        let id = b.backing_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"backing", creator.as_ref(), &id, &[b.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.escrow.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.backing.to_account_info(),
                },
                &[seeds],
            ),
            q.premium,
        )?;

        let policy_key = ctx.accounts.policy.key();
        write_policy(&mut ctx.accounts.policy, &q, max_payout, ctx.bumps.policy);
        ctx.accounts.claim.bump = ctx.bumps.claim;
        ctx.accounts.claim.policy = policy_key;
        let b = &mut ctx.accounts.backing;
        b.claims = b.claims.saturating_add(1);
        b.spent = b.spent.saturating_add(q.premium);
        emit!(PolicySold {
            policy: policy_key,
            owner: q.buyer,
            covered_mint: q.covered_mint,
            cover: q.cover,
            premium: q.premium,
            max_payout,
            expiry: q.expiry,
        });
        emit!(BackedCoverClaimed { backing: b.key(), policy: policy_key, buyer: q.buyer, premium: q.premium });
        Ok(())
    }

    /// Once a backing's offer has ended, what is left goes back to its creator and the
    /// accounts close with their rent. Covers already claimed keep running.
    pub fn close_backing(ctx: Context<CloseBacking>) -> Result<()> {
        let b = &ctx.accounts.backing;
        require!(Clock::get()?.unix_timestamp >= b.ends_at, ParachuteError::BackingStillOpen);
        let creator = b.creator;
        let id = b.backing_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"backing", creator.as_ref(), &id, &[b.bump]];
        let left = ctx.accounts.escrow.amount;
        if left > 0 {
            token::transfer(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    Transfer {
                        from: ctx.accounts.escrow.to_account_info(),
                        to: ctx.accounts.creator_usdc.to_account_info(),
                        authority: ctx.accounts.backing.to_account_info(),
                    },
                    &[seeds],
                ),
                left,
            )?;
        }
        token::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            token::CloseAccount {
                account: ctx.accounts.escrow.to_account_info(),
                destination: ctx.accounts.creator.to_account_info(),
                authority: ctx.accounts.backing.to_account_info(),
            },
            &[seeds],
        ))?;
        emit!(BackingClosed { backing: ctx.accounts.backing.key(), creator, refunded: left, claims: ctx.accounts.backing.claims });
        Ok(())
    }

    /// Take a cover token off sale. Only the seller can, and the rent comes back to them.
    pub fn cancel_listing(_ctx: Context<CancelListing>) -> Result<()> {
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

/// The checks every quote must pass, whoever sends it.
fn check_quote(q: &Quote, now: i64) -> Result<()> {
    require!(now <= q.valid_until, ParachuteError::QuoteExpired);
    require!(q.expiry > now && q.start <= now + 60, ParachuteError::BadParam);
    require!(q.s0 > 0 && q.floor < q.s0 && q.limit < q.floor, ParachuteError::BadParam);
    require!(q.cover > 0 && q.premium > 0, ParachuteError::BadParam);
    Ok(())
}

/// Reserve the most a new policy can pay, checking the vault can carry it once the
/// premium is in, and count the sale. Returns that most it can pay.
fn reserve_cover(c: &mut Config, vault_amount: u64, q: &Quote) -> Result<u64> {
    let max_payout = max_payout(q.cover, q.s0, q.floor, q.limit)?;
    let nav_after = vault_amount.checked_add(q.premium).ok_or(ParachuteError::Math)?;
    let reserved_after = c.reserved.checked_add(max_payout).ok_or(ParachuteError::Math)?;
    require!(reserved_after <= nav_after, ParachuteError::VaultFull);
    require!(
        (reserved_after as u128) * 10_000 <= (nav_after as u128) * (c.max_util_bps as u128),
        ParachuteError::VaultFull
    );
    c.reserved = reserved_after;
    c.policies_sold += 1;
    c.premiums_earned = c.premiums_earned.saturating_add(q.premium);
    Ok(max_payout)
}

fn write_policy(p: &mut Policy, q: &Quote, max_payout: u64, bump: u8) {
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
    p.bump = bump;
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

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq)]
pub struct LoanQuote {
    pub loan_id: u64,
    pub borrower: Pubkey,
    pub collateral_mint: Pubkey,
    /// Collateral in the token's base units.
    pub collateral_amount: u64,
    /// USDC lent (base units), repaid in full to get the collateral back.
    pub principal: u64,
    /// USDC kept up front: the price of the no-liquidation choice.
    pub fee: u64,
    /// The price per token at which walking away beats repaying, 1e18-scaled.
    pub strike: u128,
    pub expiry: i64,
    pub valid_until: i64,
}

impl LoanQuote {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut v = Vec::with_capacity(LOAN_LEN);
        v.extend_from_slice(LOAN_TAG);
        v.extend_from_slice(&self.loan_id.to_le_bytes());
        v.extend_from_slice(self.borrower.as_ref());
        v.extend_from_slice(self.collateral_mint.as_ref());
        v.extend_from_slice(&self.collateral_amount.to_le_bytes());
        v.extend_from_slice(&self.principal.to_le_bytes());
        v.extend_from_slice(&self.fee.to_le_bytes());
        v.extend_from_slice(&self.strike.to_le_bytes());
        v.extend_from_slice(&self.expiry.to_le_bytes());
        v.extend_from_slice(&self.valid_until.to_le_bytes());
        v
    }
}

pub fn sale_bytes(policy: &Pubkey, owner: &Pubkey, price: u64, spot: u128, valid_until: i64) -> Vec<u8> {
    let mut v = Vec::with_capacity(SALE_LEN);
    v.extend_from_slice(SALE_TAG);
    v.extend_from_slice(policy.as_ref());
    v.extend_from_slice(owner.as_ref());
    v.extend_from_slice(&price.to_le_bytes());
    v.extend_from_slice(&spot.to_le_bytes());
    v.extend_from_slice(&valid_until.to_le_bytes());
    v
}

/// The address of a policy's cover token, if it has been made into one.
pub fn cover_mint_of(policy: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"cover", policy.as_ref()], &crate::ID).0
}

/// The wallet that holds a cover token, read from a Token-2022 account that must hold it.
fn holder_of(ai: &AccountInfo, mint: &Pubkey) -> Result<Pubkey> {
    require_keys_eq!(*ai.owner, spl_token_2022::ID, ParachuteError::WrongMint);
    let data = ai.try_borrow_data()?;
    let st = spl_token_2022::extension::StateWithExtensions::<spl_token_2022::state::Account>::unpack(&data)
        .map_err(|_| error!(ParachuteError::WrongMint))?;
    require_keys_eq!(st.base.mint, *mint, ParachuteError::WrongMint);
    require!(st.base.amount == 1, ParachuteError::WrongBuyer);
    Ok(st.base.owner)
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
    SoldBack = 3,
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
    #[account(seeds = [b"book"], bump = book.bump)]
    pub book: Account<'info, Book>,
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
    #[account(seeds = [b"book"], bump = book.bump)]
    pub book: Account<'info, Book>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"lp", owner.key().as_ref()], bump = lp.bump, has_one = owner)]
    pub lp: Account<'info, LpPosition>,
    pub token_program: Program<'info, Token>,
}

/// A cover that renews itself each period from a budget the owner put in once.
#[account]
#[derive(InitSpace)]
pub struct Plan {
    pub owner: Pubkey,
    pub plan_id: u64,
    pub covered_mint: Pubkey,
    pub cover: u64,
    /// The floor as a share of the price when each cover starts, in basis points.
    pub floor_bps: u16,
    pub tenor_secs: i64,
    /// The most one period may cost.
    pub max_premium: u64,
    pub budget: u64,
    pub spent: u64,
    pub periods: u32,
    pub current_expiry: i64,
    pub last_policy: Pubkey,
    pub bump: u8,
    pub escrow_bump: u8,
}

#[derive(Accounts)]
#[instruction(plan_id: u64)]
pub struct CreatePlan<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    /// CHECK: only its address is kept; every renewal quote must name it.
    pub covered_mint: UncheckedAccount<'info>,
    #[account(
        init, payer = owner, space = 8 + Plan::INIT_SPACE,
        seeds = [b"plan", owner.key().as_ref(), plan_id.to_le_bytes().as_ref()], bump
    )]
    pub plan: Account<'info, Plan>,
    #[account(
        init, payer = owner, seeds = [b"plan_escrow", plan.key().as_ref()], bump,
        token::mint = usdc_mint, token::authority = plan
    )]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(q: Quote)]
pub struct RenewPlan<'info> {
    /// Whoever sends the renewal pays the new policy's rent.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [b"plan", plan.owner.as_ref(), plan.plan_id.to_le_bytes().as_ref()], bump = plan.bump)]
    pub plan: Account<'info, Plan>,
    #[account(mut, seeds = [b"plan_escrow", plan.key().as_ref()], bump = plan.escrow_bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        init, payer = payer, space = 8 + Policy::INIT_SPACE,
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
pub struct StopPlan<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut, close = owner, has_one = owner,
        seeds = [b"plan", owner.key().as_ref(), plan.plan_id.to_le_bytes().as_ref()], bump = plan.bump
    )]
    pub plan: Account<'info, Plan>,
    #[account(mut, seeds = [b"plan_escrow", plan.key().as_ref()], bump = plan.escrow_bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct Backing {
    pub creator: Pubkey,
    pub backing_id: u64,
    pub covered_mint: Pubkey,
    pub cover_per_wallet: u64,
    /// The floor as a share of the price when each cover starts, in basis points.
    pub floor_bps: u16,
    pub tenor_secs: i64,
    /// The most one wallet's cover may cost the backing.
    pub max_premium: u64,
    /// After this, no more claims, and the creator can take the rest back.
    pub ends_at: i64,
    pub budget: u64,
    pub spent: u64,
    pub claims: u32,
    pub bump: u8,
    pub escrow_bump: u8,
}

/// One per wallet per backing: its existence is the "already claimed" mark.
#[account]
#[derive(InitSpace)]
pub struct BackedClaim {
    pub policy: Pubkey,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(backing_id: u64)]
pub struct CreateBacking<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    /// CHECK: only its address is kept; every claim's quote must name it.
    pub covered_mint: UncheckedAccount<'info>,
    #[account(
        init, payer = creator, space = 8 + Backing::INIT_SPACE,
        seeds = [b"backing", creator.key().as_ref(), backing_id.to_le_bytes().as_ref()], bump
    )]
    pub backing: Account<'info, Backing>,
    #[account(
        init, payer = creator, seeds = [b"backing_escrow", backing.key().as_ref()], bump,
        token::mint = usdc_mint, token::authority = backing
    )]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = creator)]
    pub creator_usdc: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(q: Quote)]
pub struct ClaimBackedCover<'info> {
    /// The wallet getting the free floor; it pays only the new accounts' rent.
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(mut, seeds = [b"backing", backing.creator.as_ref(), backing.backing_id.to_le_bytes().as_ref()], bump = backing.bump)]
    pub backing: Account<'info, Backing>,
    #[account(mut, seeds = [b"backing_escrow", backing.key().as_ref()], bump = backing.escrow_bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(
        init, payer = buyer, space = 8 + BackedClaim::INIT_SPACE,
        seeds = [b"backed", backing.key().as_ref(), buyer.key().as_ref()], bump
    )]
    pub claim: Account<'info, BackedClaim>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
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
pub struct CloseBacking<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        mut, close = creator, has_one = creator,
        seeds = [b"backing", creator.key().as_ref(), backing.backing_id.to_le_bytes().as_ref()], bump = backing.bump
    )]
    pub backing: Account<'info, Backing>,
    #[account(mut, seeds = [b"backing_escrow", backing.key().as_ref()], bump = backing.escrow_bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = creator)]
    pub creator_usdc: Account<'info, TokenAccount>,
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
    /// Checked in the handler: owned by the buyer, or by the cover token's holder.
    #[account(mut, token::mint = config.usdc_mint)]
    pub owner_usdc: Account<'info, TokenAccount>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = ix_sysvar::ID)]
    pub ix_sysvar: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SellBack<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"policy", policy.policy_id.to_le_bytes().as_ref()], bump = policy.bump)]
    pub policy: Account<'info, Policy>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = owner)]
    pub owner_usdc: Account<'info, TokenAccount>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = ix_sysvar::ID)]
    pub ix_sysvar: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct TokenizePolicy<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"policy", policy.policy_id.to_le_bytes().as_ref()], bump = policy.bump)]
    pub policy: Account<'info, Policy>,
    #[account(
        init, payer = owner, seeds = [b"cover", policy.key().as_ref()], bump,
        mint::decimals = 0, mint::authority = config, mint::token_program = token_2022,
        extensions::metadata_pointer::authority = config,
        extensions::metadata_pointer::metadata_address = cover_mint,
    )]
    pub cover_mint: Box<InterfaceAccount<'info, IMint>>,
    #[account(
        init, payer = owner,
        associated_token::mint = cover_mint, associated_token::authority = owner,
        associated_token::token_program = token_2022,
    )]
    pub owner_cover: Box<InterfaceAccount<'info, ITokenAccount>>,
    pub token_2022: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Listing {
    pub seller: Pubkey,
    pub policy: Pubkey,
    pub cover_mint: Pubkey,
    pub price: u64,
    pub listed_at: i64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct ListCover<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(seeds = [b"policy", policy.policy_id.to_le_bytes().as_ref()], bump = policy.bump)]
    pub policy: Account<'info, Policy>,
    /// Only a tokenized policy's owner is a mint, so this is its cover token.
    #[account(address = policy.owner @ ParachuteError::WrongMint, mint::token_program = token_2022)]
    pub cover_mint: Box<InterfaceAccount<'info, IMint>>,
    #[account(mut, token::mint = cover_mint, token::authority = seller, token::token_program = token_2022)]
    pub seller_cover: Box<InterfaceAccount<'info, ITokenAccount>>,
    #[account(
        init, payer = seller, space = 8 + Listing::INIT_SPACE,
        seeds = [b"listing", cover_mint.key().as_ref(), seller.key().as_ref()], bump
    )]
    pub listing: Account<'info, Listing>,
    pub token_2022: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct BuyCover<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = listing.policy @ ParachuteError::BadParam)]
    pub policy: Box<Account<'info, Policy>>,
    #[account(
        mut, close = seller,
        seeds = [b"listing", listing.cover_mint.as_ref(), listing.seller.as_ref()], bump = listing.bump
    )]
    pub listing: Box<Account<'info, Listing>>,
    /// CHECK: the seller named in the listing; gets the listing's rent back.
    #[account(mut, address = listing.seller @ ParachuteError::WrongBuyer)]
    pub seller: UncheckedAccount<'info>,
    #[account(address = listing.cover_mint @ ParachuteError::WrongMint, mint::token_program = token_2022)]
    pub cover_mint: Box<InterfaceAccount<'info, IMint>>,
    #[account(mut, token::mint = cover_mint, token::authority = seller, token::token_program = token_2022)]
    pub seller_cover: Box<InterfaceAccount<'info, ITokenAccount>>,
    #[account(
        init_if_needed, payer = buyer,
        associated_token::mint = cover_mint, associated_token::authority = buyer,
        associated_token::token_program = token_2022,
    )]
    pub buyer_cover: Box<InterfaceAccount<'info, ITokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = buyer)]
    pub buyer_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = seller)]
    pub seller_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub token_2022: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelListing<'info> {
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(
        mut, close = seller,
        seeds = [b"listing", listing.cover_mint.as_ref(), seller.key().as_ref()], bump = listing.bump
    )]
    pub listing: Account<'info, Listing>,
}

#[account]
#[derive(InitSpace)]
pub struct Book {
    /// USDC out on open loans: part of the vault's value, but not in the vault.
    pub lent: u64,
    pub opened: u64,
    pub repaid: u64,
    pub defaulted: u64,
    pub bump: u8,
}

#[repr(u8)]
pub enum LoanStatus {
    Open = 0,
    Repaid = 1,
    Kept = 2,
}

#[account]
#[derive(InitSpace)]
pub struct Loan {
    pub loan_id: u64,
    pub borrower: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_amount: u64,
    pub principal: u64,
    pub fee: u64,
    pub strike: u128,
    pub start: i64,
    pub expiry: i64,
    pub status: u8,
    pub bump: u8,
    pub escrow_bump: u8,
}

#[derive(Accounts)]
pub struct InitBook<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + Book::INIT_SPACE, seeds = [b"book"], bump)]
    pub book: Account<'info, Book>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(l: LoanQuote)]
pub struct OpenLoan<'info> {
    #[account(mut)]
    pub borrower: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"book"], bump = book.bump)]
    pub book: Account<'info, Book>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = borrower)]
    pub borrower_usdc: Account<'info, TokenAccount>,
    pub collateral_mint: Account<'info, Mint>,
    #[account(mut, token::mint = collateral_mint, token::authority = borrower)]
    pub borrower_collateral: Account<'info, TokenAccount>,
    #[account(
        init, payer = borrower, space = 8 + Loan::INIT_SPACE,
        seeds = [b"loan", l.loan_id.to_le_bytes().as_ref()], bump
    )]
    pub loan: Account<'info, Loan>,
    #[account(
        init, payer = borrower, seeds = [b"escrow", l.loan_id.to_le_bytes().as_ref()], bump,
        token::mint = collateral_mint, token::authority = config
    )]
    pub escrow: Account<'info, TokenAccount>,
    /// CHECK: the instructions sysvar, checked by address.
    #[account(address = ix_sysvar::ID)]
    pub ix_sysvar: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RepayLoan<'info> {
    pub borrower: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"book"], bump = book.bump)]
    pub book: Account<'info, Book>,
    #[account(mut, address = config.vault)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"loan", loan.loan_id.to_le_bytes().as_ref()], bump = loan.bump)]
    pub loan: Account<'info, Loan>,
    #[account(mut, seeds = [b"escrow", loan.loan_id.to_le_bytes().as_ref()], bump = loan.escrow_bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = borrower)]
    pub borrower_usdc: Account<'info, TokenAccount>,
    #[account(mut, token::mint = loan.collateral_mint, token::authority = borrower)]
    pub borrower_collateral: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CloseUnpaidLoan<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"book"], bump = book.bump)]
    pub book: Account<'info, Book>,
    #[account(mut, seeds = [b"loan", loan.loan_id.to_le_bytes().as_ref()], bump = loan.bump)]
    pub loan: Account<'info, Loan>,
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
pub struct BackingStarted {
    pub backing: Pubkey,
    pub creator: Pubkey,
    pub covered_mint: Pubkey,
    pub cover_per_wallet: u64,
    pub budget: u64,
    pub ends_at: i64,
}

#[event]
pub struct BackedCoverClaimed {
    pub backing: Pubkey,
    pub policy: Pubkey,
    pub buyer: Pubkey,
    pub premium: u64,
}

#[event]
pub struct BackingClosed {
    pub backing: Pubkey,
    pub creator: Pubkey,
    pub refunded: u64,
    pub claims: u32,
}

#[event]
pub struct PlanStarted {
    pub plan: Pubkey,
    pub owner: Pubkey,
    pub covered_mint: Pubkey,
    pub cover: u64,
    pub max_premium: u64,
    pub budget: u64,
}

#[event]
pub struct PlanRenewed {
    pub plan: Pubkey,
    pub policy: Pubkey,
    pub premium: u64,
    pub period: u32,
}

#[event]
pub struct PlanStopped {
    pub plan: Pubkey,
    pub owner: Pubkey,
    pub refunded: u64,
    pub spent: u64,
}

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
pub struct LoanOpened {
    pub loan: Pubkey,
    pub borrower: Pubkey,
    pub collateral_mint: Pubkey,
    pub principal: u64,
    pub fee: u64,
    pub expiry: i64,
}
#[event]
pub struct LoanClosed {
    pub loan: Pubkey,
    pub repaid: bool,
}
#[event]
pub struct PolicySoldBack {
    pub policy: Pubkey,
    pub owner: Pubkey,
    pub price: u64,
    pub spot: u128,
}
#[event]
pub struct PolicySettled {
    pub policy: Pubkey,
    pub settle_price: u128,
    pub payout: u64,
}

#[event]
pub struct PolicyTokenized {
    pub policy: Pubkey,
    pub mint: Pubkey,
    pub holder: Pubkey,
}
#[event]
pub struct CoverListed {
    pub policy: Pubkey,
    pub seller: Pubkey,
    pub price: u64,
}
#[event]
pub struct CoverBought {
    pub policy: Pubkey,
    pub seller: Pubkey,
    pub buyer: Pubkey,
    pub price: u64,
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
    #[msg("Policy has ended; settle it instead")]
    PolicyEnded,
    #[msg("This plan's current cover hasn't ended yet")]
    PlanNotDue,
    #[msg("Quote doesn't match this plan's terms")]
    PlanTerms,
    #[msg("This period costs more than the plan allows")]
    PlanTooDear,
    #[msg("This plan's budget has run out")]
    PlanEmpty,
    #[msg("This free-floor offer has ended")]
    BackingClosed,
    #[msg("This free-floor offer has no money left")]
    BackingEmpty,
    #[msg("This free-floor offer is still open")]
    BackingStillOpen,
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
        assert_eq!(sale_bytes(&Pubkey::default(), &Pubkey::default(), 1, 1, 1).len(), SALE_LEN);
        let l = LoanQuote {
            loan_id: 1, borrower: Pubkey::default(), collateral_mint: Pubkey::default(),
            collateral_amount: 1, principal: 2, fee: 1, strike: 1, expiry: 1, valid_until: 1,
        };
        assert_eq!(l.to_bytes().len(), LOAN_LEN);
    }
}
