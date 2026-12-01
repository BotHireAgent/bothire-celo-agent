// Checks that each mined transaction carries our attribution tag. RPC errors return null from
// verifyTx, so we retry before calling a tx untagged. With AGENT_ADDRESS set, also checks the sender.
import { verifyTx } from '@celo/attribution-tags';
import { publicClient } from '../src/wallet.mjs';
import { attributionTag } from '../src/config.mjs';

async function main() {
  const tag = attributionTag();
  const hashes = process.argv.slice(2);
  if (!hashes.length) throw new Error('usage: npm run verify-tags -- <txhash> [...]');
  let bad = 0;
  for (const hash of hashes) {
    let res = null;
    for (let i = 0; i < 3 && !res; i++) {
      res = await verifyTx({ client: publicClient, hash });
      if (!res) await new Promise((r) => setTimeout(r, 1500));
    }
    let ok = !!res && res.codes.includes(tag);
    if (ok && process.env.AGENT_ADDRESS) {
      const tx = await publicClient.getTransaction({ hash });
      if (tx.from.toLowerCase() !== process.env.AGENT_ADDRESS.toLowerCase()) { ok = false; res.note = `sent by ${tx.from}, not AGENT_ADDRESS`; }
    }
    if (!ok) bad++;
    console.log(`${ok ? 'OK  ' : 'MISS'} ${hash} ${res ? JSON.stringify(res) : '(no suffix or RPC error)'}`);
  }
  if (bad) process.exitCode = 1;
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
