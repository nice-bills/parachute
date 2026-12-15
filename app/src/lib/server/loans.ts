import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import { connection, readConfig, sendAsOracle } from "./chain";
import { oracle, sign } from "./oracle";
import { coinDetail, dailyPrices } from "../coingecko";
import { LOAN, loanGrid, loanPrice, RULES } from "../pricing";
import { TEST_TOKENS, TestToken, testTokenByMint, testTokenBySymbol } from "../testTokens";
import {
  PROGRAM_ID, LOAN_DISC, LOAN_STATUS, bookPda, decodeBook, decodeLoan, loanMessage, loanPda, closeUnpaidLoanIx, priceToU128, u128ToPrice,
  LoanQuote,
} from "../onchain";

// Borrowing with no liquidation. The test tokens on devnet are copies of real coins, and every
// price here comes from the real coin on CoinGecko: the price now for the collateral's value and a
// year of daily closes for the chance it ends below the loan.

export function tokenFor(sym: string): TestToken {
  const t = testTokenBySymbol(sym) ?? testTokenByMint(sym);
  if (!t) throw new Error(`Borrowing works against ${TEST_TOKENS.map((x) => x.symbol).join(", ")} for now.`);
  return t;
}

export async function marketFor(t: TestToken, fresh = false) {
  const [coin, hist] = await Promise.all([coinDetail(t.coingeckoId, { fresh }), dailyPrices(t.coingeckoId)]);
  const prices = hist.map((p) => p[1]);
  const maxUsd = coin.volume24h ? coin.volume24h * RULES.maxCoverOfVolume : null;
  return { coin, hist, prices, maxUsd };
}

/** Every loan size and length for an amount of a test token. */
export async function previewLoans(sym: string, amount: number) {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Enter a valid token amount.");
  const t = tokenFor(sym);
  const m = await marketFor(t);
  if (!(m.coin.price > 0)) throw new Error(`No live price for ${t.symbol} right now.`);
  const collateralUsd = amount > 0 ? amount * m.coin.price : 0;
  return {
    token: t,
    price: m.coin.price,
    change24h: m.coin.change24h,
    image: m.coin.image,
    collateralUsd,
    history: m.hist.slice(-90),
    grid: collateralUsd > 0 ? loanGrid(m.prices, collateralUsd, m.maxUsd) : [],
    at: new Date().toISOString(),
  };
}

/** Price one loan from fresh CoinGecko data and sign its terms. The borrower picks only the token,
 *  how much of it, how much to borrow and for how long; every number in the terms is ours. */
export async function signLoan(body: { token: string; amount: number; ltvPct: number; days: number; borrower: string }) {
  const t = tokenFor(body.token);
  const borrower = new PublicKey(body.borrower);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || !(amount > 0)) throw new Error("Pick how many tokens to put up.");
  const ltvPct = Number(body.ltvPct);
  const days = Number(body.days);
  if (!Number.isFinite(ltvPct) || !Number.isFinite(days) || !LOAN.ltvs.includes(ltvPct) || !LOAN.days.includes(days))
    throw new Error("Pick a loan size and length that Parachute offers.");
  const m = await marketFor(t, true);
  if (!(m.coin.price > 0)) throw new Error(`No live price for ${t.symbol} right now.`);
  const collateralUsd = amount * m.coin.price;
  if (!Number.isFinite(collateralUsd)) throw new Error("Token amount is out of range.");
  const r = loanPrice({ prices: m.prices, collateralUsd, ltvPct, days, maxUsd: m.maxUsd });
  if (!r.ok) throw new Error(r.reason);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const id = new BigUint64Array(1);
  crypto.getRandomValues(id);
  const rawCollateral = Math.round(amount * 10 ** t.decimals);
  if (!Number.isSafeInteger(rawCollateral) || rawCollateral <= 0) throw new Error("Token amount is out of range.");
  const collateralAmount = BigInt(rawCollateral);
  const principal = BigInt(Math.round(r.principal * 1e6));
  const fee = BigInt(Math.max(1, Math.round(r.fee * 1e6)));
  const l: LoanQuote = {
    loanId: id[0] >> 16n,
    borrower,
    collateralMint: new PublicKey(t.mint),
    collateralAmount,
    principal,
    fee,
    strike: priceToU128(r.principal / amount),
    expiry: now + BigInt(r.days * 86_400),
    validUntil: now + 90n,
  };
  const msg = loanMessage(l);
  return {
    loan: {
      loanId: l.loanId.toString(), borrower: borrower.toBase58(), collateralMint: t.mint, collateralAmount: collateralAmount.toString(),
      principal: principal.toString(), fee: fee.toString(), strike: l.strike.toString(), expiry: l.expiry.toString(), validUntil: l.validUntil.toString(),
    },
    address: loanPda(l.loanId).toBase58(),
    message: Buffer.from(msg).toString("base64"),
    signature: Buffer.from(sign(msg)).toString("base64"),
    oracle: oracle().publicKey.toBase58(),
    terms: r,
    price: m.coin.price,
    symbol: t.symbol,
  };
}

export type LoanView = ReturnType<typeof viewLoan>;
function viewLoan(address: string, l: ReturnType<typeof decodeLoan>) {
  const t = testTokenByMint(l.collateralMint.toBase58());
  const amount = t ? Number(l.collateralAmount) / 10 ** t.decimals : Number(l.collateralAmount);
  const graceEnd = Number(l.expiry) + LOAN.graceDays * 86_400;
  return {
    address,
    loanId: l.loanId.toString(),
    borrower: l.borrower.toBase58(),
    mint: l.collateralMint.toBase58(),
    symbol: t?.symbol ?? "?",
    decimals: t?.decimals ?? 0,
    amount,
    principal: Number(l.principal) / 1e6,
    fee: Number(l.fee) / 1e6,
    strike: u128ToPrice(l.strike),
    start: Number(l.start),
    expiry: Number(l.expiry),
    graceEnd,
    status: LOAN_STATUS[l.status] ?? String(l.status),
  };
}

/** Every loan on chain, or one borrower's, newest first. */
export async function listLoans(borrower?: string) {
  const filters = [{ memcmp: { offset: 0, bytes: bs58.encode(LOAN_DISC()) } }];
  if (borrower) filters.push({ memcmp: { offset: 16, bytes: new PublicKey(borrower).toBase58() } });
  const accs = await connection.getProgramAccounts(PROGRAM_ID, { filters });
  return accs.map(({ pubkey, account }) => viewLoan(pubkey.toBase58(), decodeLoan(account.data))).sort((a, b) => b.start - a.start);
}

export async function readBook() {
  const acc = await connection.getAccountInfo(bookPda());
  if (!acc || !acc.owner.equals(PROGRAM_ID)) return null;
  const b = decodeBook(acc.data);
  return { lent: Number(b.lent) / 1e6, opened: Number(b.opened), repaid: Number(b.repaid), defaulted: Number(b.defaulted) };
}

/** After the due date and the grace day, close an unpaid loan: the vault keeps the tokens. Anyone may ask. */
export async function closeUnpaid(address: string) {
  const key = new PublicKey(address);
  const acc = await connection.getAccountInfo(key);
  if (!acc || !acc.owner.equals(PROGRAM_ID)) throw new Error("No such loan.");
  const l = decodeLoan(acc.data);
  if (l.status !== 0) throw new Error("This loan has already ended.");
  if (Date.now() / 1000 <= Number(l.expiry) + LOAN.graceDays * 86_400) throw new Error("This loan can still be paid back.");
  await readConfig();
  const sig = await sendAsOracle([closeUnpaidLoanIx(oracle().publicKey, l.loanId)]);
  return { signature: sig };
}

/** Close every unpaid loan past its grace day. Run with settling. */
export async function closeAllUnpaid() {
  const now = Date.now() / 1000;
  const due = (await listLoans()).filter((l) => l.status === "Open" && now > l.graceEnd);
  const out: { address: string; signature?: string; error?: string }[] = [];
  for (const l of due) {
    try {
      out.push({ address: l.address, ...(await closeUnpaid(l.address)) });
    } catch (e) {
      out.push({ address: l.address, error: (e as Error).message });
    }
  }
  return out;
}
