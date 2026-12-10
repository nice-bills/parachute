export default function Attribution({ what = "Prices" }: { what?: string }) {
  return (
    <p className="text-[11px] text-slate-500">
      {what}: Data by{" "}
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer" className="underline hover:text-slate-300">
        CoinGecko API
      </a>
    </p>
  );
}
