"use client";
// Parachute's own wallet picker. It lists the wallets this browser can reach:
// - on a computer, the wallet extensions it finds (Phantom, Solflare, Backpack and others);
// - on Android, "Wallet on this phone", which asks the phone which wallet app to use;
// - on iPhone, Phantom and Solflare, which open only to approve and then send you back.
// The site itself always stays in the person's normal browser.
import { createContext, ReactNode, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
// The name Solana's Mobile Wallet Adapter registers under on Android.
const SolanaMobileWalletAdapterWalletName = "Mobile Wallet Adapter";
import { confirm, explainFailure, explorer } from "@/lib/client";
import { HANDOFF_FAILED, isHandingOff, RETURNED_TX_KEY, TX_DONE_KEY, TX_FINISHED_EVENT, WAITING_KEY, type ReturnedTx, type TxDone } from "@/lib/deeplinkWallet";
import bs58 from "bs58";

function explain(msg: string, logs?: string[]) {
  return explainFailure(logs, msg);
}

const Ctx = createContext<{ open: () => void }>({ open: () => {} });
export const useConnectSheet = () => useContext(Ctx);

export function WalletUIProvider({ children }: { children: ReactNode }) {
  const [show, setShow] = useState(false);
  const open = useCallback(() => setShow(true), []);
  return (
    <Ctx.Provider value={{ open }}>
      {children}
      {show && <ConnectSheet onClose={() => setShow(false)} />}
    </Ctx.Provider>
  );
}

function hint(name: string, state: WalletReadyState) {
  if (name === SolanaMobileWalletAdapterWalletName) return "Pick any wallet app on this phone";
  if (state === WalletReadyState.Installed) return "Found in this browser";
  return "Opens the app to approve, then brings you back here";
}

function ConnectSheet({ onClose }: { onClose: () => void }) {
  const { wallets, select, wallet, connecting } = useWallet();
  const [picked, setPicked] = useState<string | null>(null);
  const list = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  // Detected wallets first, then the phone options.
  list.sort((a, b) => Number(b.readyState === WalletReadyState.Installed) - Number(a.readyState === WalletReadyState.Installed));

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  function choose(name: WalletName) {
    setPicked(name);
    if (wallet?.adapter.name === name) wallet.adapter.connect().catch(() => setPicked(null)).then(onClose);
    else select(name); // the provider connects as soon as the wallet is selected
  }
  const { connected } = useWallet();
  useEffect(() => {
    if (connected && picked) onClose();
  }, [connected, picked, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="connect-title">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/70 backdrop-blur-[2px]" />
      <div className="sheet relative w-full max-w-sm rounded-t-[30px] bg-surface p-5 pb-[max(20px,env(safe-area-inset-bottom))] shadow-[0_24px_60px_-20px_rgb(13_15_20/0.35)] sm:rounded-[30px]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="connect-title" className="font-display text-2xl font-extrabold tracking-[-0.02em] text-ink">Connect a wallet</h2>
            <p className="mt-1 text-sm text-ink-2">Parachute runs on Solana devnet. Nothing here costs real money.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 flex h-10 w-10 items-center justify-center rounded-lg text-ink-2 hover:bg-ink/[0.05]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {list.length ? (
          <ul className="mt-5 space-y-2">
            {list.map((w) => (
              <li key={w.adapter.name}>
                <button
                  onClick={() => choose(w.adapter.name)}
                  disabled={!!picked && connecting}
                  className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-paper px-3 py-2.5 text-left transition-[transform,border-color] duration-150 hover:bg-sunk active:scale-[0.98] disabled:opacity-60"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={w.adapter.icon} alt="" width={32} height={32} className="h-8 w-8 rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">{w.adapter.name === SolanaMobileWalletAdapterWalletName ? "Wallet on this phone" : w.adapter.name}</span>
                    <span className="block truncate text-xs text-ink-2">{picked === w.adapter.name ? "Waiting for your wallet…" : hint(w.adapter.name, w.readyState)}</span>
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-ink-3"><path d="M9 6l6 6-6 6" /></svg>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-5 rounded-xl bg-sunk px-4 py-3 text-sm text-ink-2">
            This browser has no Solana wallet. Add the Phantom, Solflare or Backpack extension, then reload this page.
          </p>
        )}
      </div>
    </div>
  );
}

export function ConnectButton() {
  const { publicKey, disconnect, wallet } = useWallet();
  const { open } = useConnectSheet();
  const [menu, setMenu] = useState(false);
  if (!publicKey)
    return (
      <button onClick={open} className="whitespace-nowrap rounded-full bg-ink px-4 py-2 text-sm font-semibold text-paper transition-[transform,background-color] duration-150 hover:bg-ink/85 active:scale-[0.97]">
        Connect
      </button>
    );
  const a = publicKey.toBase58();
  return (
    <div className="relative">
      <button onClick={() => setMenu(!menu)} aria-expanded={menu} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-surface px-3.5 py-2 text-sm font-medium text-ink num">
        {wallet && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wallet.adapter.icon} alt="" width={16} height={16} className="h-4 w-4 rounded" />
        )}
        {a.slice(0, 4)}…{a.slice(-4)}
      </button>
      {menu && (
        <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-44 rounded-xl border border-line bg-surface p-1 shadow-[0_16px_40px_-16px_rgb(13_15_20/0.3)]">
          <button onClick={() => { navigator.clipboard?.writeText(a); setMenu(false); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-ink/[0.05]">Copy address</button>
          <button onClick={() => { disconnect(); setMenu(false); }} className="block w-full rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-ink/[0.05]">Disconnect</button>
        </div>
      )}
    </div>
  );
}

/** Run `cb` when a wallet trip that this tab started finished in the tab iOS opened. */
export function useTxFinished(cb: (d: TxDone) => void) {
  useEffect(() => {
    const h = (e: Event) => cb((e as CustomEvent<TxDone>).detail);
    window.addEventListener(TX_FINISHED_EVENT, h);
    return () => window.removeEventListener(TX_FINISHED_EVENT, h);
  }, [cb]);
}

/** Tell the site's other tabs how the wallet trip ended (iOS brings you back in a new tab). */
function publishDone(r: ReturnedTx, ok: boolean, error?: string) {
  try {
    localStorage.setItem(TX_DONE_KEY, JSON.stringify({ wallet: r.wallet, label: r.label, signature: r.signature, ok, error, at: Date.now() } satisfies TxDone));
  } catch {}
}

// After an iPhone wallet approves a transaction it sends you back to a fresh page.
// This says what happened and waits for Solana to confirm it.
/** What the wallet app sent back, shown at the top of the page (in the flow, so it hides nothing). */
export function PhoneReturnNotice() {
  const { connection } = useConnection();
  const [r, setR] = useState<ReturnedTx | null>(null);
  const [state, setState] = useState<"checking" | "done" | "failed">("checking");
  const [many, setMany] = useState<{ ok: number; total: number } | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  // The tab that went to the wallet: when the result shows up from the tab iOS opened, show it here too.
  useEffect(() => {
    function pickup() {
      let waiting = 0;
      let d: TxDone | null = null;
      try {
        waiting = Number(sessionStorage.getItem(WAITING_KEY) || 0);
        if (!waiting) return;
        d = JSON.parse(localStorage.getItem(TX_DONE_KEY) || "null");
      } catch {
        return;
      }
      if (!d || d.at < waiting) return;
      sessionStorage.removeItem(WAITING_KEY);
      setR({ wallet: d.wallet, label: d.label, signature: d.signature, error: d.error, at: d.at });
      setState(d.ok ? "done" : "failed");
      window.dispatchEvent(new CustomEvent<TxDone>(TX_FINISHED_EVENT, { detail: d }));
    }
    pickup();
    const iv = setInterval(pickup, 1500);
    window.addEventListener("storage", pickup);
    window.addEventListener("focus", pickup);
    window.addEventListener("pageshow", pickup);
    document.addEventListener("visibilitychange", pickup);
    return () => {
      clearInterval(iv);
      window.removeEventListener("storage", pickup);
      window.removeEventListener("focus", pickup);
      window.removeEventListener("pageshow", pickup);
      document.removeEventListener("visibilitychange", pickup);
    };
  }, []);
  // Send what the wallet signed. This runs in the tab you're looking at: the tab the wallet opened
  // closes itself straight away when it can, so the tab you started in does the work.
  useEffect(() => {
    let running = false;
    async function run() {
      if (running || isHandingOff() || document.visibilityState !== "visible") return;
      let v: ReturnedTx | null = null;
      try {
        v = JSON.parse(localStorage.getItem(RETURNED_TX_KEY) || "null");
      } catch {}
      if (!v) return;
      localStorage.removeItem(RETURNED_TX_KEY);
      if (Date.now() - v.at > 10 * 60_000) return;
      running = true;
      try {
        sessionStorage.removeItem(WAITING_KEY);
      } catch {}
      const ret = v;
      setR(ret);
      setState("checking");
      setMany(null);
      setFail(null);
      const finish = (ok: boolean, error?: string, signature = ret.signature) => {
        const d: TxDone = { wallet: ret.wallet, label: ret.label, signature, ok, error, at: Date.now() };
        publishDone({ ...ret, signature }, ok, error);
        window.dispatchEvent(new CustomEvent<TxDone>(TX_FINISHED_EVENT, { detail: d }));
      };
      try {
        if (ret.signedAll?.length) {
          // "Protect all": send each policy, then count how many Solana confirmed.
          const total = ret.signedAll.length;
          const sigs = ret.signatures ?? [];
          const results = await Promise.all(
            ret.signedAll.map(async (t, i) => {
              try {
                await connection.sendRawTransaction(bs58.decode(t), { skipPreflight: false, maxRetries: 5 });
              } catch (e) {
                if (!/already been processed/i.test((e as Error).message || "")) return false;
              }
              return sigs[i] ? confirm(connection, sigs[i], 90_000).then(() => true, () => false) : false;
            }),
          );
          const ok = results.filter(Boolean).length;
          setMany({ ok, total });
          setState(ok ? "done" : "failed");
          return finish(ok > 0, ok ? undefined : "Solana didn't confirm them.");
        }
        if (ret.error) {
          const error = `${ret.wallet} didn't sign it: ${ret.error}`;
          return finish(false, error);
        }
        if (ret.signed) {
          try {
            await connection.sendRawTransaction(bs58.decode(ret.signed), { skipPreflight: false, maxRetries: 5 });
          } catch (e) {
            // Sent twice (for example after a reload) is fine; anything else is the real reason it failed.
            const msg = (e as Error).message || "";
            if (!/already been processed/i.test(msg)) {
              const logs = (e as { logs?: string[] }).logs ?? (await (e as { getLogs?: (c: unknown) => Promise<string[]> }).getLogs?.(connection).catch(() => undefined));
              const error = explain(msg, logs);
              setR({ ...ret, signature: undefined });
              setFail(error);
              return finish(false, error, undefined);
            }
          }
        }
        if (!ret.signature) {
          setState("failed");
          return finish(false, "The wallet sent nothing back.");
        }
        await confirm(connection, ret.signature, 90_000).then(
          () => {
            setState("done");
            finish(true);
          },
          () => {
            setState("failed");
            finish(false, "Solana hasn't confirmed it yet.");
          },
        );
      } finally {
        running = false;
      }
    }
    run();
    const onVis = () => run();
    window.addEventListener(HANDOFF_FAILED, onVis);
    window.addEventListener("focus", onVis);
    window.addEventListener("pageshow", onVis);
    window.addEventListener("storage", onVis);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener(HANDOFF_FAILED, onVis);
      window.removeEventListener("focus", onVis);
      window.removeEventListener("pageshow", onVis);
      window.removeEventListener("storage", onVis);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [connection]);
  const leaving = useSyncExternalStore(
    (cb) => {
      window.addEventListener(HANDOFF_FAILED, cb);
      return () => window.removeEventListener(HANDOFF_FAILED, cb);
    },
    isHandingOff,
    () => false,
  );
  // The wallet opened this tab and it's closing itself: cover it so nothing flashes.
  if (leaving)
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-paper px-8 text-center">
        <p className="text-[17px] font-semibold text-ink">Approved. Taking you back to Parachute…</p>
      </div>
    );
  if (!r) return null;
  const what = r.label ?? "Your transaction";
  return (
    <div className="mx-auto w-full max-w-6xl px-5 pt-3 md:px-8" role="status">
      <div className="rounded-2xl bg-surface px-4 py-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {fail ? (
            <p className="text-ink">{fail}</p>
          ) : r.error ? (
            <>
              <p className="text-ink">
                {r.wallet} didn&apos;t sign it: {r.error}
              </p>
              <p className="mt-1 text-xs text-ink-2">
                If {r.wallet} said it couldn&apos;t simulate the request, check that its Testnet Mode is set to Solana Devnet, then try again.
              </p>
            </>
          ) : state === "checking" ? (
            <p className="text-ink">{r.wallet} sent it. Waiting for Solana to confirm…</p>
          ) : state === "done" ? (
            <p className="text-good">
              {many && many.ok < many.total ? `${many.ok} of ${many.total} went through. Open Policies to see which.` : `${what} went through.`}
            </p>
          ) : (
            <p className="text-bad">Solana hasn&apos;t confirmed it yet.</p>
          )}
          {r.signature && (
            <a href={explorer("tx", r.signature)} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-ink-2 underline underline-offset-2">
              See it on Solana Explorer
            </a>
          )}
        </div>
        <button onClick={() => setR(null)} aria-label="Dismiss" className="-mr-1 text-ink-3 hover:text-ink">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      </div>
    </div>
  );
}
