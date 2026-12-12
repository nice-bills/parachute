"use client";
// Connect-and-return wallet for phone browsers.
//
// On a phone, Safari and Chrome have no wallet extension. Instead of opening this site inside the
// wallet app's own browser, we use the wallets' deeplink protocol: the wallet app opens only to
// approve (connect, or sign and send one transaction) and then sends the person back to this page
// in their normal browser. Messages are end-to-end encrypted with an x25519 key made here.
//
// Phantom: https://docs.phantom.com/phantom-deeplinks/deeplinks-ios-and-android
// Solflare uses the same protocol at solflare.com/ul/v1.
import {
  BaseWalletAdapter,
  WalletName,
  WalletReadyState,
  WalletConnectionError,
  WalletNotConnectedError,
  WalletSendTransactionError,
  type SupportedTransactionVersions,
  type TransactionOrVersionedTransaction,
} from "@solana/wallet-adapter-base";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { PHANTOM_ICON, SOLFLARE_ICON } from "./walletIcons";

type Kind = "phantom" | "solflare";
const CFG: Record<Kind, { name: string; base: string; url: string; icon: string; keyParam: string }> = {
  phantom: { name: "Phantom", base: "https://phantom.app/ul/v1", url: "https://phantom.app", icon: PHANTOM_ICON, keyParam: "phantom_encryption_public_key" },
  solflare: { name: "Solflare", base: "https://solflare.com/ul/v1", url: "https://solflare.com", icon: SOLFLARE_ICON, keyParam: "solflare_encryption_public_key" },
};

// The query parameter we add to the return address, so we know what came back.
const RET = "pcw";
const RETURN_PARAMS = [RET, "nonce", "data", "errorCode", "errorMessage", "phantom_encryption_public_key", "solflare_encryption_public_key"];

type Session = { publicKey: string; session: string; walletKey: string; dappSecret: string };
// `signed` is the wallet-signed transaction (base58); the page sends it to Solana itself.
// `signedAll` and `signatures` come back from "Protect all", which signs several at once.
export type ReturnedTx = { wallet: string; signature?: string; signed?: string; signedAll?: string[]; signatures?: string[]; error?: string; label?: string; at: number };

const store = {
  get<T>(k: string): T | null {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown) {
    localStorage.setItem(k, JSON.stringify(v));
  },
  del(k: string) {
    localStorage.removeItem(k);
  },
};
const sessionKey = (k: Kind) => `parachute:${k}:session`;
const pendingKey = (k: Kind) => `parachute:${k}:pending`; // dapp keypair while a connect is out
const txLabelKey = (k: Kind) => `parachute:${k}:txlabel`;
export const RETURNED_TX_KEY = "parachute:returned-tx";
export const RETURNED_TX_EVENT = "parachute:returned-tx";
// iOS opens the wallet's way back in a new Safari tab. The tab that sent you to the wallet keeps a
// note (per tab) that it's waiting; the tab the wallet opens writes the result where every tab of
// the site can read it, so the first tab updates itself when you go back to it.
export const WAITING_KEY = "parachute:waiting";
export const TX_DONE_KEY = "parachute:tx-done";
export const TX_FINISHED_EVENT = "parachute:tx-finished";
export type TxDone = { wallet: string; label?: string; signature?: string; ok: boolean; error?: string; at: number };
// When this tab leaves for the wallet it notes the time where every tab can read it. The tab the
// wallet opens on the way back sees that note and closes itself, so you land back in this tab and
// this tab finishes the job: one Parachute tab, however many times you approve.
const LEFT_KEY = "parachute:left-for-wallet";
export const HANDOFF_FAILED = "parachute:handoff-failed";
let handingOff = false;
/** True for a moment in a tab the wallet opened, while it tries to close itself. */
export const isHandingOff = () => handingOff;
function markWaiting() {
  try {
    sessionStorage.setItem(WAITING_KEY, String(Date.now()));
    localStorage.setItem(LEFT_KEY, String(Date.now()));
  } catch {}
}
function tryHandoff(sameTab: boolean) {
  let left = 0;
  try {
    left = Number(localStorage.getItem(LEFT_KEY) || 0);
    localStorage.removeItem(LEFT_KEY);
  } catch {}
  // Only a brand-new tab the wallet opened (nothing to go back to in it) closes itself, and only
  // when a Parachute tab just sent you to the wallet. Safari allows a script to close such a tab.
  if (sameTab || !left || Date.now() - left > 15 * 60_000 || window.history.length > 1) return;
  handingOff = true;
  setTimeout(() => {
    try {
      window.close();
    } catch {}
  }, 80);
  // Still here: the browser kept the tab open, so this tab does the work instead.
  setTimeout(() => {
    handingOff = false;
    window.dispatchEvent(new Event(HANDOFF_FAILED));
  }, 1200);
}

/** True on an iPhone/iPad/Android browser that has no wallet built in (not a wallet's own browser). */
export function isPlainPhoneBrowser() {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent;
  const phone = /iPhone|iPad|iPod|Android/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const w = window as unknown as { phantom?: unknown; solflare?: unknown; solana?: unknown; backpack?: unknown };
  return phone && !w.phantom && !w.solflare && !w.solana && !w.backpack;
}
const isIOS = () => typeof navigator !== "undefined" && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)));

function returnLink(kind: Kind, what: "connect" | "tx" | "txs") {
  const u = new URL(window.location.href);
  for (const p of RETURN_PARAMS) u.searchParams.delete(p);
  u.searchParams.set(RET, `${kind}-${what}`);
  return u.toString();
}

function cleanUrl() {
  const u = new URL(window.location.href);
  for (const p of RETURN_PARAMS) u.searchParams.delete(p);
  window.history.replaceState(window.history.state, "", u.pathname + (u.search === "?" ? "" : u.search) + u.hash);
}

function open(kind: Kind, method: string, params: Record<string, string>) {
  const u = new URL(`${CFG[kind].base}/${method}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  window.location.href = u.toString();
}

function sharedSecret(walletKey: string, dappSecret: string) {
  return nacl.box.before(bs58.decode(walletKey), bs58.decode(dappSecret));
}
function decrypt(data: string, nonce: string, shared: Uint8Array) {
  const out = nacl.box.open.after(bs58.decode(data), bs58.decode(nonce), shared);
  if (!out) throw new Error("Could not read the wallet's reply.");
  return JSON.parse(new TextDecoder().decode(out));
}
function encrypt(payload: unknown, shared: Uint8Array) {
  const nonce = nacl.randomBytes(24);
  const box = nacl.box.after(new TextEncoder().encode(JSON.stringify(payload)), nonce, shared);
  return { nonce: bs58.encode(nonce), payload: bs58.encode(box) };
}

function firstSignature(bytes: Uint8Array) {
  try {
    return bs58.encode(VersionedTransaction.deserialize(bytes).signatures[0]);
  } catch {
    const sig = Transaction.from(bytes).signature;
    return sig ? bs58.encode(sig) : undefined;
  }
}

/** Read what a wallet sent back in the address, once, when the page loads. */
let handledReturn = false;
function handleReturn() {
  if (handledReturn || typeof window === "undefined") return;
  handledReturn = true;
  const q = new URLSearchParams(window.location.search);
  const tag = q.get(RET);
  if (!tag) return;
  // Came back to the same tab (it still has its own waiting note): this tab handles the result.
  let sameTab = false;
  try {
    sameTab = !!sessionStorage.getItem(WAITING_KEY);
    sessionStorage.removeItem(WAITING_KEY);
  } catch {}
  const [kind, what] = tag.split("-") as [Kind, string];
  if (!CFG[kind]) return;
  const err = q.get("errorMessage") || q.get("errorCode");
  try {
    if (what === "connect") {
      const pending = store.get<{ dappSecret: string }>(pendingKey(kind));
      store.del(pendingKey(kind));
      const walletKey = q.get(CFG[kind].keyParam);
      const nonce = q.get("nonce");
      const data = q.get("data");
      if (!err && pending && walletKey && nonce && data) {
        const res = decrypt(data, nonce, sharedSecret(walletKey, pending.dappSecret));
        store.set(sessionKey(kind), { publicKey: res.public_key, session: res.session, walletKey, dappSecret: pending.dappSecret } satisfies Session);
        localStorage.setItem("walletName", JSON.stringify(CFG[kind].name));
      }
    } else if (what === "tx" || what === "txs") {
      const s = store.get<Session>(sessionKey(kind));
      const label = store.get<string>(txLabelKey(kind)) ?? undefined;
      store.del(txLabelKey(kind));
      const nonce = q.get("nonce");
      const data = q.get("data");
      let out: ReturnedTx = { wallet: CFG[kind].name, label, at: Date.now() };
      if (err) out.error = err;
      else if (s && nonce && data) {
        const res = decrypt(data, nonce, sharedSecret(s.walletKey, s.dappSecret));
        if (what === "txs") {
          // signAllTransactions returns them in the order they were sent.
          const all: string[] = res.transactions ?? [];
          out = { ...out, signedAll: all, signatures: all.map((t) => firstSignature(bs58.decode(t)) ?? "") };
        } else {
          // signTransaction returns the signed transaction; its first signature is the transaction id.
          const signed: string = res.transaction;
          out = { ...out, signed, signature: firstSignature(bs58.decode(signed)) };
        }
      }
      else out.error = "The wallet sent nothing back.";
      store.set(RETURNED_TX_KEY, out);
    }
  } catch (e) {
    if (what === "tx" || what === "txs") store.set(RETURNED_TX_KEY, { wallet: CFG[kind].name, error: (e as Error).message, at: Date.now() } satisfies ReturnedTx);
  } finally {
    cleanUrl();
    tryHandoff(sameTab);
  }
}

/** Remember what the next transaction is for, so the page can say so when the wallet sends you back. */
export function labelNextPhoneTx(label: string) {
  if (typeof window === "undefined") return;
  for (const k of Object.keys(CFG) as Kind[]) store.set(txLabelKey(k), label);
}

class DeeplinkWalletAdapter extends BaseWalletAdapter {
  name: WalletName;
  url: string;
  icon: string;
  readyState: WalletReadyState;
  publicKey: PublicKey | null = null;
  connecting = false;
  supportedTransactionVersions: SupportedTransactionVersions = new Set(["legacy", 0] as const);
  private kind: Kind;

  constructor(kind: Kind) {
    super();
    this.kind = kind;
    this.name = CFG[kind].name as WalletName;
    this.url = CFG[kind].url;
    this.icon = CFG[kind].icon;
    handleReturn();
    // The connect finished in the tab the wallet opened (which then closed): pick up the session here.
    if (typeof window !== "undefined") {
      const pick = () => {
        if (!this.publicKey && this.connecting && this.restore()) this.connecting = false;
      };
      window.addEventListener("storage", (e) => e.key === sessionKey(kind) && pick());
      window.addEventListener("focus", pick);
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && pick());
    }
    // Shown only in a phone browser with no wallet in it. On a computer the browser extension
    // (Wallet Standard) is used; inside a wallet's own browser, its built-in wallet is used.
    this.readyState = isPlainPhoneBrowser() && isIOS() ? WalletReadyState.Loadable : WalletReadyState.Unsupported;
  }

  private restore() {
    const s = store.get<Session>(sessionKey(this.kind));
    if (!s) return false;
    this.publicKey = new PublicKey(s.publicKey);
    this.emit("connect", this.publicKey);
    return true;
  }

  // Coming back to the page: use the saved session, never send the person to the wallet unasked.
  async autoConnect() {
    if (!this.restore()) throw new WalletConnectionError("Not connected yet.");
  }

  async connect() {
    if (this.publicKey) return;
    if (this.restore()) return;
    this.connecting = true;
    const kp = nacl.box.keyPair();
    store.set(pendingKey(this.kind), { dappSecret: bs58.encode(kp.secretKey) });
    markWaiting();
    open(this.kind, "connect", {
      app_url: window.location.origin,
      dapp_encryption_public_key: bs58.encode(kp.publicKey),
      redirect_link: returnLink(this.kind, "connect"),
      cluster: "devnet",
    });
    // The page is leaving for the wallet app; it comes back as a fresh load.
    await new Promise<never>(() => {});
  }

  async disconnect() {
    store.del(sessionKey(this.kind));
    this.publicKey = null;
    this.emit("disconnect");
  }

  async sendTransaction(tx: TransactionOrVersionedTransaction<this["supportedTransactionVersions"]>, connection: Connection): Promise<string> {
    const s = store.get<Session>(sessionKey(this.kind));
    if (!s || !this.publicKey) throw new WalletNotConnectedError();
    try {
      let bytes: Uint8Array;
      if (tx instanceof VersionedTransaction) bytes = tx.serialize();
      else {
        const t = tx as Transaction;
        t.feePayer ??= this.publicKey;
        if (!t.recentBlockhash) t.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
        bytes = t.serialize({ requireAllSignatures: false, verifySignatures: false });
      }
      const shared = sharedSecret(s.walletKey, s.dappSecret);
      const { nonce, payload } = encrypt({ transaction: bs58.encode(bytes), session: s.session }, shared);
      // Phantom no longer supports signAndSendTransaction by deeplink, so ask only for a signature;
      // the page sends the signed transaction to Solana when the wallet brings you back.
      markWaiting();
      open(this.kind, "signTransaction", {
        dapp_encryption_public_key: bs58.encode(nacl.box.keyPair.fromSecretKey(bs58.decode(s.dappSecret)).publicKey),
        nonce,
        redirect_link: returnLink(this.kind, "tx"),
        payload,
      });
    } catch (e) {
      throw new WalletSendTransactionError((e as Error).message, e);
    }
    return new Promise<string>(() => {});
  }

  /**
   * Whole-wallet cover: one trip to the wallet to sign every policy. The wallet brings you back
   * with all of them signed, and the page sends each one to Solana.
   */
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
    const s = store.get<Session>(sessionKey(this.kind));
    if (!s || !this.publicKey) throw new WalletNotConnectedError();
    const encoded = txs.map((tx) =>
      bs58.encode(tx instanceof VersionedTransaction ? tx.serialize() : (tx as Transaction).serialize({ requireAllSignatures: false, verifySignatures: false })),
    );
    const shared = sharedSecret(s.walletKey, s.dappSecret);
    const { nonce, payload } = encrypt({ transactions: encoded, session: s.session }, shared);
    markWaiting();
    open(this.kind, "signAllTransactions", {
      dapp_encryption_public_key: bs58.encode(nacl.box.keyPair.fromSecretKey(bs58.decode(s.dappSecret)).publicKey),
      nonce,
      redirect_link: returnLink(this.kind, "txs"),
      payload,
    });
    return new Promise<T[]>(() => {});
  }
}

export const phoneWallets = () => [new DeeplinkWalletAdapter("phantom"), new DeeplinkWalletAdapter("solflare")];
