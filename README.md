# Parachute

**In plain words:** Parachute lets anyone who holds a small Solana token buy a price floor for a day or a week. If the token falls past the floor, they get paid in USDC, a digital dollar. Today the only protection is selling. With Parachute you keep the token and still have a safety net.

It works like travel insurance, but for a token you're holding this week.

![Buying a floor on BONK](docs/screenshots/cover.png)

**Try it:** https://getparachute.onrender.com

*Data by [CoinGecko API](https://www.coingecko.com/en/api). Runs on Solana devnet with test USDC.*

---

## The problem

Small tokens crash often, and nobody sells protection for them.

In a CoinGecko daily-price sample over the past year, **62 of 83 volatile Solana tokens lost 30% or more in a single week at least once**. The median token's worst week was a 34% drop. Big tokens like SOL have options markets. A memecoin holder has two choices: sell, or watch.

## What it does

- **Buy a token with a floor built in.** One slide swaps USDC into BONK, WIF or JUP and buys its cover, in the same transaction. The swap is priced from Jupiter's best mainnet route (CoinGecko when Jupiter can't be reached). On devnet it fills from a Parachute test pool at that price, in test tokens.
- **Borrow without liquidation.** Put up BONK, WIF or JUP and get USDC now, for 7, 14 or 30 days. Pay back to get your tokens. If the price falls below the loan, you can walk away and keep the USDC; nothing is ever sold out from under you. The fee is priced from the token's CoinGecko history, like a floor.
- **Free floors, paid for by a token's team.** A token's creator puts USDC aside on the Free floors page (`/back`) and picks the floor, how long each floor lasts, the cover per buyer and how many buyers. Each wallet can claim one free floor while the offer is open, priced fresh from CoinGecko and never above the most per buyer the creator set. When the offer ends, whatever wasn't used goes back to the creator. Every offer has its own link to share.
- **A free crash-risk check.** Paste any Solana token's address or type its name on `/check`. No wallet needed. It says how often the token has ended a week (or a day, for new tokens) more than 10%, 20% or 30% lower, its worst week, the onchain warning signs (who can mint more or freeze wallets, how much the 10 biggest wallets hold, how much is in its pools) and what a floor under it costs. The same data is at `/api/risk?q=`.
- **Cover you can trade.** Any open cover can become one token (Token-2022, with its name and terms on chain). Whoever holds it owns the cover: they get the payout and can sell it back, and they can send it or sell it to anyone for USDC, with the payment and the token swapped in one step.
- **Cover that keeps itself going.** Choose "4 times", "8 times" or "12 times" and pay a budget once. A new cover starts each time the last one ends, on the same token, amount, floor and length, priced fresh from CoinGecko and never above the cap you saw. You see the cost each time, the cap and the most you can spend before you sign. Stop any time and the unspent budget comes straight back.
- **Not a stop-loss.** A stop-loss sells your tokens the moment the price touches a level, so a quick dip can sell you at the bottom and you miss the bounce. A cover keeps your tokens and pays only if the price ends below your floor, on an average, so one bad minute can't set it off. The Cover page shows how many times a stop-loss at the same level would have sold you out on that token, and how often the price was back by the end.
- **You keep the upside and cap the damage.** Pick a token, a length (1 to 30 days) and a floor (10%, 20% or 30% below today). If the price ends below the floor, you're paid the difference, up to a limit.
- **You see a fair price, and why.** Every price is worked out from that token's own history on CoinGecko, blended with how similar tokens crashed, and shown next to the textbook price.
- **You say it in one sentence and see it on a chart.** "Protect $1,000 of BONK for 7 days. If it falls more than 10%, I get paid." Drag the floor line on the price chart and the sentence and price follow; edit the sentence and the line moves.
- **You see how often it would have paid.** The chart shades every past week this exact cover would have paid out ("13 of the last 52 weeks").
- **A crash-cost index for the long tail (`/vix`).** The Long-Tail VIX shows what it costs to insure against a 10% weekly drop across Solana memecoins, majors, tokenized stocks (xStocks) and gold. Each token's score is 55% its last 30 days of CoinGecko volatility and 45% what a 7-day, 10% floor costs, on the same yearly scale as the VIX. The headline is the median memecoin score. The same numbers are at `/api/vix` and as an SVG badge at `/api/vix/badge`, and the floor prices behind them are onchain in the index accounts below (`publish_index`), so a bot or another program can read them too.
- **You can compare across the long tail.** The Explore page ranks what a week of protection costs on 19 Solana tokens: majors, memecoins, tokenized stocks (xStocks) and tokenized gold.
- **Clean covers get cheaper.** Each cover in a row that ends without a payout takes 5% off your next one, up to 15%. It's read from your own policies onchain, so there's no account to keep.
- **You can earn the other side.** Deposit test USDC in the vault and you own a share of every premium that comes in and every payout that goes out. The Vault page shows your share, what it has earned since you joined and the yearly pace from the last 7 days. You can't withdraw money that backs cover already sold.
- **Every week has a crash report.** The This week page shows which tokens fell more than 10%, 20% or 30% over the last 7 days, what a cover bought a week ago would have cost and paid, with a link to share. The same data is at `/api/report`.
- **You can buy it from an X post.** A Solana Action (Blink) sells the same cover inside any Blink-aware client, and the share card has a Post on X button.
- **A live counter.** Covers bought, wallets, payouts and loans, read from the chain every 30 seconds.
- **Your payout doesn't depend on trusting a company.** The money sits in a Solana program. It pays only what the signed CoinGecko settlement price says, and it refuses any quote that wasn't signed exactly as sold.

## How it works

1. Fill in the sentence: tap the token, the amount, the length or the floor. Connect a wallet and it fills in from your biggest holding. Or pick a token on Explore, or search any Solana token by name or mint address.
2. Drag the floor line on the chart to 10%, 20% or 30% below today. You get a price in a second, and the past weeks it would have paid are shaded.
3. Connect a wallet and buy. Your premium goes into the shared vault, and the vault sets aside your maximum payout.
4. When the policy ends, press **Settle** on the policies page. The program uses the average CoinGecko price over the last 6 hours (1-day) or 24 hours (7-day) and pays you if it's below your floor.
5. People who deposit into the vault earn the premiums, and carry the risk.

**Stocks and gold:** xStocks and tokenized gold follow markets that close at weekends, so they get 7- or 14-day cover, bought on a weekday (UTC), and every policy ends on a trading day. They're priced on their own history (crypto peers would mislead), and are listed only when they trade at least $1M a day on CoinGecko, so the settlement price is fair.

**Example:** you cover $1,000 of BONK for 7 days with a floor 10% down and a limit 40% down. If BONK ends 25% down, you get $150. If it ends 50% down, you get the most this floor pays: $300.

## Why now

- CoinGecko has prices for thousands of long-tail Solana tokens, with a year of daily history even for coins far too small for any options market. That history is what makes per-token pricing possible.
- Solana is cheap enough to sell a $50 policy and settle it onchain, and a program can check a signature inside the same transaction. So the price signer signs a quote, and the program refuses it if even one number changes.

## Proof it works

| | |
|---|---|
| ![Proof page](docs/screenshots/proof.png) | ![Try-to-cheat page](docs/screenshots/red-team.png) |
| **The prices hold up on a year of real crashes.** Paid out vs. priced: Parachute 0.80, textbook model 0.57 (1.00 is perfect). | **Up to 29 live devnet attacks, all refused.** Each one is a real transaction, simulated on devnet. |
| ![Policies](docs/screenshots/policies.png) | |
| **Real policies on devnet**, settled from CoinGecko prices. | |

- **Backtest (`/proof`):** we priced 36,057 past floors on 80 tokens (the CoinGecko universe filtered to volatile tokens with at least 60 days of history, capped at 25 per size tier), each using only prices known on that day, then checked what actually happened. Parachute's prices matched real payouts more closely than the textbook model overall, for both lengths, and for micro, small and mid caps. It charged micro caps 45% less than the textbook, and the vault still made money on them.
- **What it gets wrong:** it overcharges the 6 large caps (too few peers), and in a head-to-head where buyers always take the cheaper price, the textbook vault earned more than Parachute (both were profitable). The token list is today's CoinGecko list, so tokens that died and were delisted are missing; that understates crashes. All of this is on the proof page.
- **Attack tests:** 17 checks on a local chain (`npm run e2e:local`), up to 29 on devnet (`/red-team`, 27–29 run depending on active devnet covers, all refused), and 13 for auto-renew on a local chain (`app/scripts/plan-local.ts`), covering quotes, settlement, sell-back, the vault, loans and cover tokens.

## How a cover settles, and who controls the price

**How it settles.** When a cover ends, anyone can ask for it to be settled; the server's keeper does it within minutes, and the Covers page has a Settle button too. The server reads CoinGecko's prices for the last 24 hours (6 hours for a 1-day cover) from `/coins/{id}/market_chart/range` and takes their time-weighted average, so one trade at the last minute can't decide it. It signs that one number together with the cover's address, token and end time, and sends it. The program checks the signature, works out the payout itself (the fall below the floor, down to the limit, on the amount covered), and pays it from money that was set aside the moment the cover was sold. A cover can be settled only once, only after it ends, and never for more than that reserved amount.

**Who controls the price.** One price-signing key, kept only on the hosted server and named in the program's config ([`9YsWtzHy…`](https://explorer.solana.com/address/9YsWtzHyMBdDsbiRb6wSQL81XqR3yxkXUmNUVWdbqWqG?cluster=devnet)). This is the trust point, so here is exactly what it can and can't do:

- It signs quotes and settlement prices. It can't move money by itself: every payout is worked out by the program and capped at what that cover reserved, and it can't take vault money or change a cover after it's sold.
- Every quote is signed exactly as sold. Change one number (price, floor, buyer, end date) and the program refuses it.
- Anyone can check a settlement. The signed price, its window and the cover are on chain, and the same average can be worked out from CoinGecko's public price history for that window.
- What it could do wrong: sign a false settlement price. That could pay a cover up to its reserved amount when it shouldn't, or pay nothing when it should. The vault's admin key can replace the signer (`set_oracle`), but it can't take anyone's money either.
- A production version would need several independent signers to agree on each price, or check it against an onchain price feed, with a short delay before large payouts.

## Deployed (Solana devnet)

| What | Address |
|---|---|
| Program | [`4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP`](https://explorer.solana.com/address/4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP?cluster=devnet) |
| Vault config | [`2xHevJJz9YTpfSTcUoCYKk2ymgtvBKftsSqcRPdBaxja`](https://explorer.solana.com/address/2xHevJJz9YTpfSTcUoCYKk2ymgtvBKftsSqcRPdBaxja?cluster=devnet) |
| Vault (test USDC) | [`Fa2s4RaryxKXNhkX73VankTtk97ipciugrqXM7jkmHAv`](https://explorer.solana.com/address/Fa2s4RaryxKXNhkX73VankTtk97ipciugrqXM7jkmHAv?cluster=devnet) |
| Test USDC mint | [`izygPxKQoRD3HCoJew5pxfxheBMkdW656815NCHiFaD`](https://explorer.solana.com/address/izygPxKQoRD3HCoJew5pxfxheBMkdW656815NCHiFaD?cluster=devnet) |
| Price signer (oracle, hosted) | [`9YsWtzHyMBdDsbiRb6wSQL81XqR3yxkXUmNUVWdbqWqG`](https://explorer.solana.com/address/9YsWtzHyMBdDsbiRb6wSQL81XqR3yxkXUmNUVWdbqWqG?cluster=devnet) |

- Program source: [`program/programs/parachute/src/lib.rs`](program/programs/parachute/src/lib.rs).
- [`program/deploy/parachute.so`](program/deploy/parachute.so) is byte-for-byte the deployed program. `solana program dump -u devnet 4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP out.so && sha256sum out.so program/deploy/parachute.so` prints `c60e53249f9274f9ca0e1b22610d240aad7fc92944b14e273e5ea675b9c77bc7` for both.
- Public addresses are also in [`deploy.devnet.json`](deploy.devnet.json).

---

## How the CoinGecko API is used

CoinGecko is where every number in Parachute comes from. Remove it and there is no price, no settlement and no proof.

| Job | Endpoint | Where |
|---|---|---|
| Find a token by name or mint address | `/search`, `/coins/solana/contract/{mint}` | [`app/src/lib/coingecko.ts`](app/src/lib/coingecko.ts) (`search`, `coinByMint`), [`app/src/lib/server/market.ts`](app/src/lib/server/market.ts) |
| Price, market cap and 24h volume (size tier, cover cap) | `/coins/{id}` | `coinDetail` in `coingecko.ts` |
| A year of daily closes to price the floor | `/coins/{id}/market_chart?days=365&interval=daily` | `dailyPrices`, used by [`app/src/lib/pricing.ts`](app/src/lib/pricing.ts) |
| Settlement: average price over the last 6 or 24 hours | `/coins/{id}/market_chart/range` | `rangePrices`, used by [`app/src/lib/server/settle.ts`](app/src/lib/server/settle.ts) |
| Explore page: what a week of cover costs on 19 tokens, with a 52-week replay and a 30-day sparkline | `/coins/{id}`, `/coins/{id}/market_chart` | [`app/src/lib/server/explore.ts`](app/src/lib/server/explore.ts), [`app/scripts/build-explore.ts`](app/scripts/build-explore.ts) |
| Weekly crash report: last week's fall, what cover cost a week ago (priced only on data before it) and what it would have paid | `/coins/{id}/market_chart` (via the Explore snapshot) | [`app/src/lib/server/explore.ts`](app/src/lib/server/explore.ts) (`lastWeek`), [`app/src/app/api/report/route.ts`](app/src/app/api/report/route.ts) |
| No-claim discount: settle a wallet's ended covers before counting them | `/coins/{id}/market_chart/range` | [`app/src/lib/server/settle.ts`](app/src/lib/server/settle.ts), [`app/src/lib/server/streak.ts`](app/src/lib/server/streak.ts) |
| Replay: which past weeks the chosen cover would have paid | `/coins/{id}/market_chart?days=365` | [`app/src/lib/replay.ts`](app/src/lib/replay.ts) |
| Wallet start: value the connected wallet's tokens | `/coins/{id}` (via the Explore snapshot), matched by mint | [`app/src/app/api/holdings/route.ts`](app/src/app/api/holdings/route.ts) |
| The 80-token backtest universe and peer priors | `/coins/markets?category=solana-meme-coins` and `solana-ecosystem` | [`app/scripts/backtest.ts`](app/scripts/backtest.ts) |

How a price is made ([`pricing.ts`](app/src/lib/pricing.ts)):

1. Take the token's daily returns from CoinGecko and divide each by the volatility at that time (an exponentially weighted average), so a calm past and a wild present are comparable.
2. Replay 20,000 random 1- or 7-day runs built from those past moves at today's volatility, and average what the floor would pay.
3. Blend that with the same number for peer tokens of the same size. The token's own history gets more weight the more of it there is (an insurer's credibility weight, n / (n + k)).
4. Add a 30% margin, with a minimum price of 0.2% of cover. Refuse to sell if a full payout is more likely than 10%, any payout is more likely than 45%, the token has under 21 days of history, or the cover is more than 0.2% of its 24-hour volume.

The key is read only from the environment (`COINGECKO_API_KEY` for a paid plan, `COINGECKO_DEMO_KEY` for a free Demo key). With no key, it falls back to CoinGecko's public API and spaces out its calls. "Data by CoinGecko API" is shown on every page that shows prices.

## How Solana is used

The Anchor program in [`lib.rs`](program/programs/parachute/src/lib.rs) holds the money and enforces the rules:

- **Vault:** `deposit` and `withdraw` issue and burn vault shares. Nobody can withdraw money that backs open policies.
- **`buy_policy`:** accepts a quote only if the instruction before it is an ed25519 signature from the price signer over the exact quote bytes (buyer, token, cover, premium, floor, limit, start, expiry, valid-until). It checks the buyer signed, the quote hasn't expired and the vault won't go past 50% reserved, then takes the premium and reserves the maximum payout.
- **`settle_policy`:** after expiry, takes a signed CoinGecko average price, computes the payout onchain and pays the owner (or whoever holds the cover token). It can't run twice.
- **`sell_back`:** before expiry, the owner can sell a cover back to the vault at a signed price, never more than it could pay.
- **Buy with a floor:** the server builds one versioned transaction with an address lookup table: the USDC payment, the test-pool token delivery, the ed25519 check and `buy_policy`. The buyer's wallet signs it once.
- **Loans:** `open_loan` checks a signed loan quote (collateral, principal, fee, strike, due date), moves the collateral into a program escrow and lends from the vault. `repay_loan` returns the collateral, until a grace day after the due date. After that, anyone can call `close_unpaid_loan` and the vault keeps the collateral.
- **Cover tokens:** `tokenize_policy` mints one Token-2022 token with its name, symbol and link on chain, then gives up the right to mint more, and makes the token the policy's owner. From then on settlement and sell-back check who holds that one token. `list_cover` lets the holder approve a listing to move just that token; `buy_cover` pays the seller and moves the token in one step; `cancel_listing` takes it off sale.
- **Auto-renew:** `create_plan` takes the budget into a USDC account owned by the plan itself and fixes the terms (token, amount, floor, length, most per period). `renew_plan` buys the next cover only after the last one has ended, only from a price-signer quote made for the plan's owner that matches those terms, and never above the cap; anyone can send it, and the cover belongs to the owner. `stop_plan` sends the rest of the budget back and closes the plan; only the owner can. The app sends the first cover in the same transaction as `create_plan`.
- **Free floors:** `create_backing` moves the creator's budget into a USDC account owned by the offer and fixes its terms (token, cover per wallet, floor, length, most per wallet, when it closes). `claim_backed_cover` buys one cover for the wallet that signs, only from a price-signer quote made for that wallet that matches the terms and stays under the cap; it opens a record at `["backed", offer, wallet]`, so a second claim from the same wallet fails. `close_backing` sends the rest back to the creator, only after the offer has closed and only to the creator. Tested on devnet through the live site (`app/scripts/backing-e2e.ts`).
- **Solana Actions (Blink):** [`/api/actions/cover`](app/src/app/api/actions/cover/route.ts) answers `GET` with the cover and its price, and `POST` with a ready-to-sign transaction (signed quote + ed25519 check + `buy_policy`, plus test USDC on devnet if the wallet has none). [`/actions.json`](app/src/app/actions.json/route.ts) maps it for Blink clients. Tested on devnet from a brand-new wallet.
- **`publish_index`:** the price signer writes each token's current floor prices to an account at a fixed address (`["index", mint]`), so other Solana programs can read what protection costs. It's live for 10 tokens.

## Run it

You need Node 20+ and, for the local chain, the [Solana CLI](https://solana.com/docs/intro/installation).

### 1. The app against the devnet deployment (read-only)

```bash
cd app
npm ci
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. Search, quotes, the vault, policies, proof and try-to-cheat pages all work. Buying needs the devnet price signer's key, which isn't public, so use option 2 to buy and settle yourself.

### 2. Everything on a local chain with your own keys

```bash
# from the repo root
solana-test-validator --reset --bpf-program 4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP program/deploy/parachute.so
```

In a second terminal:

```bash
cd app
npm ci
npm run make-keys      # makes ../.keys/deployer.json and ../.keys/oracle.json (gitignored)
npm run setup:local    # creates test USDC and the vault, seeds 50,000; writes ../deploy.local.json
npm run e2e:local      # a real buy and settle plus every attack; ends with "17 passed, 0 failed"
```

To use the app on the local chain, put this in `app/.env.local`, with the mint printed by `setup:local`:

```bash
ORACLE_KEYPAIR_PATH=../.keys/oracle.json
NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899
NEXT_PUBLIC_PROGRAM_ID=4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP
NEXT_PUBLIC_USDC_MINT=<usdcMint from ../deploy.local.json>
```

Then `npm run dev`, set your wallet to the local network, press **Get test USDC**, and buy a floor.

### 3. Host it always on (Modal)

[`modal/parachute.py`](modal/parachute.py) builds the app into a container and keeps one copy running, so there is no warm-up. It reads its secrets from a Modal secret named `parachute` (`ORACLE_SEED`, `COINGECKO_API_KEY`) and keeps the Explore table on a Modal Volume. `SITE_URL` sets the address that Blinks and cover tokens link to; the live site uses https://getparachute.onrender.com, a Render rewrite to the Modal app. That one running copy also settles ended covers and renews auto-renewing ones every few minutes.

```bash
pip install modal
modal setup                      # signs in through the browser
modal deploy modal/parachute.py  # prints the site's address
```

[`.github/workflows/modal.yml`](.github/workflows/modal.yml) redeploys on every push to `main` once `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` are saved in the repo's Actions secrets.

### Other commands

| Command | What it does |
|---|---|
| `npm run backtest` | Rebuilds `public/proof.json` and `public/priors.json` from CoinGecko (slow without a key). |
| `npm run explore` | Rebuilds `public/explore.json`, the Explore page's snapshot (add `--fresh` to skip the cache). |
| `npm run publish-index` | Publishes the protection index for 10 tokens (needs the oracle key). |
| `cd program && cargo test` | Unit tests for the payout maths. |
| `cd program && anchor build` | Rebuilds the program (Anchor 0.32.1). |

## Known limits

- Devnet only, with test USDC. Nothing here is real money.
- The no-claim discount counts only covers of $50 or more that ended in the last 30 days, and applies only up to the smallest cover in the streak, so a run of tiny covers can't buy a discount on a large one. Covers that ended but aren't settled yet are settled first.
- Vault yield on devnet is tiny because only a few test covers have been sold. The figure is real, not a projection.
- One price signer signs quotes and settlements. It's the trust point; see [How a cover settles, and who controls the price](#how-a-cover-settles-and-who-controls-the-price).
- Auto-renew depends on someone sending the renewal. The server's keeper does it every few minutes; if the server were down, the next cover would start late and there would be a gap with no cover. Nothing is spent during a gap.
- The vault is one pool for every token, capped at 50% reserved. It doesn't yet limit total cover per token across many buyers, beyond the volume cap on each policy.
- Wallet start reads the wallet's real (mainnet) holdings to fill in the sentence; buying still happens on devnet with test USDC. Explore covers a fixed list of 19 tokens; any other Solana token can still be searched on the home page.
- The backtest misses delisted tokens, so real crash rates are likely higher than it shows.
- Buy with a floor fills from a test pool on devnet, at Jupiter's (or CoinGecko's) mainnet price. On mainnet the same transaction would call Jupiter's swap instead.
- Public devnet RPC won't search token accounts by mint, so the app finds who holds a cover token from the token's recent transactions, then checks that account directly. The program itself checks the holder on every payout and sell-back, so a wrong guess can only make a transaction fail, never pay the wrong wallet.
- If someone burns a cover token, the money reserved for that cover stays locked in the vault. A fix would let `settle_policy` release it once the token's supply is 0.
- When a loan goes unpaid the vault keeps the collateral, but it stays in the program's escrow: there's no instruction yet to move it out or sell it.
- A new loan counts both covers and loans against the 50% cap. A new cover counts only other covers, so cover sold after loans can take the total past 50%. These last three need fixing before mainnet.

## Layout

```
program/                 Anchor program (Rust) and the deployed binary
app/src/lib/pricing.ts   pricing engine
app/src/lib/coingecko.ts CoinGecko client
app/src/lib/onchain.ts   instruction builders and account decoders
app/src/app/             pages (/buy, /, /borrow, /policies, /vault, /explore, /proof, /red-team) and API routes, incl. the Blink
app/src/lib/universe.ts  the Explore token list and the weekday rule for stocks and gold
app/scripts/             setup, backtest, attack tests, index publisher
```

Data by [CoinGecko API](https://www.coingecko.com/en/api).
