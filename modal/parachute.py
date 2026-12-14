"""Parachute on Modal: one always-on container running the Next.js app.

Deploy from the repo root:   modal deploy modal/parachute.py
The site's address is printed at the end, like https://<workspace>--parachute.modal.run

Settings come from a Modal secret named "parachute" (create it in the Modal dashboard):
  ORACLE_SEED          the same value as on Render, so the price signer stays 9YsW…
  SITE_PASSWORD        no longer used: the site is public, so web() drops it before starting
  COINGECKO_API_KEY    the CoinGecko key (or COINGECKO_DEMO_KEY for a demo key)
"""
from pathlib import Path
import subprocess

import modal

APP_DIR = Path(__file__).resolve().parent.parent / "app"

# Public settings. NEXT_PUBLIC_* values are built into the pages, so they are set before the build.
PUBLIC_ENV = {
    "NEXT_TELEMETRY_DISABLED": "1",
    "NEXT_PUBLIC_RPC_URL": "https://api.devnet.solana.com",
    "NEXT_PUBLIC_PROGRAM_ID": "4YkSwpGscvPzYvd7ghuKXaEc6tqg7K9y8MKfX5sKtSNP",
    "NEXT_PUBLIC_USDC_MINT": "izygPxKQoRD3HCoJew5pxfxheBMkdW656815NCHiFaD",
    # Where the app keeps what should outlast a restart (the Explore table).
    "DATA_DIR": "/data",
    # The public address Blinks and cover tokens link to (a Render rewrite to this app).
    "SITE_URL": "https://getparachute.onrender.com",
}

image = (
    modal.Image.from_registry("node:22-bookworm-slim", add_python="3.12")
    .env(PUBLIC_ENV)
    # The app's files without anything built or secret: installs and builds happen in the image.
    .add_local_dir(
        APP_DIR,
        "/app",
        copy=True,
        ignore=["node_modules", ".next", ".env", ".env.*", "*.log", "tsconfig.tsbuildinfo"],
    )
    .run_commands("cd /app && npm ci --no-audit --no-fund && npm run build")
)

app = modal.App("parachute")
data = modal.Volume.from_name("parachute-data", create_if_missing=True)


@app.function(
    image=image,
    secrets=[modal.Secret.from_name("parachute")],
    volumes={"/data": data},
    # Always one copy running, so there is never a warm-up. Half a core and 1 GB is
    # about $23 a month at Modal's prices; one copy is plenty for a devnet demo, and
    # it keeps the in-memory caches and the keeper in one place.
    min_containers=1,
    max_containers=1,
    cpu=0.5,
    memory=1024,
    timeout=24 * 60 * 60,
)
@modal.concurrent(max_inputs=200)
@modal.web_server(3000, startup_timeout=180, label="parachute")
def web():
    import os

    # The site is public (since Dec 14), so the preview password is left out even if
    # the "parachute" secret still holds one.
    env = {k: v for k, v in os.environ.items() if k != "SITE_PASSWORD"}
    subprocess.Popen("cd /app && exec npx next start -p 3000 -H 0.0.0.0", shell=True, env=env)
