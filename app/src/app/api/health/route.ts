import { oraclePublicKey } from "@/lib/server/oracle";

// Health check. Also shows the price signer's public key (never the secret), so the
// program's oracle can be pointed at it after the host generates the key.
export function GET() {
  return Response.json({ ok: true, signer: oraclePublicKey() });
}
