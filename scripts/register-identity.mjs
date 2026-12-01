// Registers the agent's ERC-8004 identity on Celo mainnet from the agent wallet.
// Default is a dry run (simulate only). Pass --send to broadcast. The tx carries the attribution tag.
import fs from 'node:fs';
import { parseEventLogs } from 'viem';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { IDENTITY_REGISTRY } from '../src/config.mjs';

const abi = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable', inputs: [{ name: 'agentURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'event', name: 'Registered', inputs: [{ name: 'agentId', type: 'uint256', indexed: true }, { name: 'agentURI', type: 'string', indexed: false }, { name: 'owner', type: 'address', indexed: true }] },
];

const send = process.argv.includes('--send');
const { client, account, tag } = agentWallet();
const json = fs.readFileSync(new URL('../agent/registration.json', import.meta.url), 'utf8');
JSON.parse(json); // must be valid JSON
const agentURI = `data:application/json;base64,${Buffer.from(json).toString('base64')}`;

const already = await publicClient.readContract({ address: IDENTITY_REGISTRY, abi, functionName: 'balanceOf', args: [account.address] });
console.log(`agent wallet ${account.address} | tag ${tag} | identities already owned: ${already}`);
const identityFile = new URL('../runs/identity.json', import.meta.url);
if (fs.existsSync(identityFile) && !process.argv.includes('--again')) {
  console.log('runs/identity.json exists: this agent is already registered. Pass --again to register another identity.');
  process.exit(0);
}
if (already > 0n && !process.argv.includes('--again')) {
  console.log('This wallet already owns an identity. Pass --again to register another one.');
  process.exit(0);
}

const { request } = await publicClient.simulateContract({ account, address: IDENTITY_REGISTRY, abi, functionName: 'register', args: [agentURI] });
console.log('simulation ok');
if (!send) { console.log('dry run; pass --send to broadcast'); process.exit(0); }

const hash = await client.writeContract(request);
console.log('tx sent', hash);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`register reverted: ${hash}`);
const [ev] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Registered' });
if (!ev) throw new Error(`no Registered event in ${hash}; check it on the explorer before retrying`);
const out = { agentId: ev?.args.agentId?.toString(), owner: ev?.args.owner, tx: hash, block: receipt.blockNumber.toString(), registry: IDENTITY_REGISTRY, chainId: 42220 };
fs.mkdirSync(new URL('../runs/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../runs/identity.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
