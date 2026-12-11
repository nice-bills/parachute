// Make the two local keys the scripts need, if they don't exist yet:
//   ../.keys/deployer.json  pays for setup and owns the vault config
//   ../.keys/oracle.json    signs quotes and settlement prices, and mints test USDC
// The folder is gitignored. Never reuse these keys on mainnet.
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";

const dir = path.resolve(__dirname, "../../.keys");
fs.mkdirSync(dir, { recursive: true });
for (const name of ["deployer", "oracle"]) {
  const f = path.join(dir, `${name}.json`);
  if (fs.existsSync(f)) {
    console.log(`${name}: kept ${f}`);
    continue;
  }
  const k = Keypair.generate();
  fs.writeFileSync(f, JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
  console.log(`${name}: ${k.publicKey.toBase58()} -> ${f}`);
}
