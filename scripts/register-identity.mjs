// Registers the agent's ERC-8004 identity on Celo mainnet from the agent wallet.
// Default is a dry run (simulate only). Pass --send to broadcast. The tx carries the attribution tag.
// Edit agent/registration.json first: the copy in this repo describes BotHire's own agent.
import fs from 'node:fs';
import { parseEventLogs } from 'viem';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { IDENTITY_REGISTRY } from '../src/config.mjs';

const abi = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable', inputs: [{ name: 'agentURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'event', name: 'Registered', inputs: [{ name: 'agentId', type: 'uint256', indexed: true }, { name: 'agentURI', type: 'string', indexed: false }, { name: 'owner', type: 'address', indexed: true }] },
];

async function main() {
  const send = process.argv.includes('--send');
  const again = process.argv.includes('--again');
  const { client, account, tag } = agentWallet();
  const json = fs.readFileSync(new URL('../agent/registration.json', import.meta.url), 'utf8');
  JSON.parse(json); // must be valid JSON
  const agentURI = `data:application/json;base64,${Buffer.from(json).toString('base64')}`;

  const already = await publicClient.readContract({ address: IDENTITY_REGISTRY, abi, functionName: 'balanceOf', args: [account.address] });
  console.log(`agent wallet ${account.address} | tag ${tag} | identities already owned: ${already}`);
  const identityFile = new URL('../runs/identity.json', import.meta.url);
  if (fs.existsSync(identityFile) && !again) {
    console.log('runs/identity.json exists (it records our agent). Pass --again to ignore it.');
    return;
  }
  if (already > 0n && !again) {
    console.log('This wallet already owns an identity. Pass --again to register another one.');
    return;
  }

  const { request } = await publicClient.simulateContract({ account, address: IDENTITY_REGISTRY, abi, functionName: 'register', args: [agentURI] });
  console.log('simulation ok');
  if (!send) { console.log('dry run; pass --send to broadcast'); return; }

  let hash;
  try {
    hash = await client.writeContract(request);
  } catch (e) {
    throw new Error(`send failed (${e.shortMessage || e.message}); it may have been broadcast: check the wallet's latest transactions before re-running`);
  }
  console.log('tx sent', hash);
  let receipt;
  try {
    receipt = await publicClient.waitForTransactionReceipt({ hash });
  } catch (e) {
    throw new Error(`sent; do NOT re-run — check https://celoscan.io/tx/${hash} (${e.shortMessage || e.message})`);
  }
  if (receipt.status !== 'success') throw new Error(`register reverted: ${hash}`);
  const [ev] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Registered' });
  if (!ev) throw new Error(`no Registered event in ${hash}; do NOT re-run, check it on the explorer`);
  const out = { agentId: ev.args.agentId.toString(), owner: ev.args.owner, tx: hash, block: receipt.blockNumber.toString(), registry: IDENTITY_REGISTRY, chainId: 42220 };
  fs.mkdirSync(new URL('../runs/', import.meta.url), { recursive: true });
  fs.writeFileSync(identityFile, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
