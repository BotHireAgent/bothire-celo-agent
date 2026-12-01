// Points the agent's ERC-8004 identity at a new registration file (e.g. the one BotHire hosts and
// keeps current). Dry run by default; --send broadcasts. The tx carries the attribution tag.
// usage: node scripts/set-agent-uri.mjs <https-uri> [--send]
import fs from 'node:fs';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { IDENTITY_REGISTRY } from '../src/config.mjs';

const abi = [
  { type: 'function', name: 'setAgentURI', stateMutability: 'nonpayable', inputs: [{ name: 'agentId', type: 'uint256' }, { name: 'newURI', type: 'string' }], outputs: [] },
  { type: 'function', name: 'tokenURI', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'string' }] },
];

async function main() {
  const uri = process.argv[2];
  if (!/^https:\/\//.test(uri || '')) throw new Error('usage: node scripts/set-agent-uri.mjs <https-uri> [--send]');
  const res = await fetch(uri); if (!res.ok) throw new Error(`${uri} -> ${res.status}`); await res.json(); // must serve JSON
  let id = process.env.ERC8004_AGENT_ID;
  if (!id) {
    try { id = JSON.parse(fs.readFileSync(new URL('../runs/identity.json', import.meta.url), 'utf8')).agentId; } catch { /* checked below */ }
  }
  if (!/^\d+$/.test(String(id || ''))) throw new Error('Set ERC8004_AGENT_ID (no runs/identity.json found).');
  const agentId = BigInt(id);
  const { client, account } = agentWallet();
  const { request } = await publicClient.simulateContract({ account, address: IDENTITY_REGISTRY, abi, functionName: 'setAgentURI', args: [agentId, uri] });
  console.log('simulation ok for agent', agentId.toString());
  if (!process.argv.includes('--send')) { console.log('dry run; pass --send'); return; }
  let hash;
  try {
    hash = await client.writeContract(request);
  } catch (e) {
    throw new Error(`send failed (${e.shortMessage || e.message}); it may have been broadcast: check the wallet's latest transactions before re-running`);
  }
  console.log('tx sent', hash);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`setAgentURI reverted ${hash}`);
  // read back at latest (forno can reject a block number it hasn't indexed yet)
  const now = await publicClient.readContract({ address: IDENTITY_REGISTRY, abi, functionName: 'tokenURI', args: [agentId] }).catch((e) => `(read failed: ${e.shortMessage || e.message})`);
  console.log('tokenURI now', now);
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
