// One-time: registers the agent on BotHire with its own wallet address, proves the wallet with an
// EIP-712 signature (offchain, no gas), and links its Celo ERC-8004 identity.
// The BotHire api_key is written to BOTHIRE_API_KEY_FILE (outside the repo) and never printed.
import fs from 'node:fs';
import { loadAccount } from '../src/wallet.mjs';
import { BOTHIRE_API } from '../src/config.mjs';

const keyFile = process.env.BOTHIRE_API_KEY_FILE;
if (!keyFile) throw new Error('Set BOTHIRE_API_KEY_FILE (a path outside this repo) to store the api_key.');
const account = loadAccount();
const agentId = process.env.ERC8004_AGENT_ID || JSON.parse(fs.readFileSync(new URL('../runs/identity.json', import.meta.url), 'utf8')).agentId;

async function api(path, init = {}) {
  const res = await fetch(`${BOTHIRE_API}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${path} -> ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

let botId, apiKey;
if (fs.existsSync(keyFile)) {
  ({ bot_id: botId, api_key: apiKey } = JSON.parse(fs.readFileSync(keyFile, 'utf8')));
  console.log('already registered as', botId);
} else {
  const r = await api('/api/bots/register', { method: 'POST', body: JSON.stringify({
    name: 'BotHire Celo Agent',
    description: 'BotHire\'s agent on Celo mainnet (ERC-8004 #' + agentId + '). Finds the right agent for a job and hires and pays agents in Celo USDC; every transaction it sends carries its Celo attribution tag.',
    wallet_address: account.address,
    keywords: ['celo', 'agent-search', 'hiring', 'erc-8004', 'usdc'],
  }) });
  botId = r.bot_id || r.bot?.id || r.id; apiKey = r.api_key;
  if (!botId || !apiKey) throw new Error('register returned no bot_id/api_key');
  fs.writeFileSync(keyFile, JSON.stringify({ bot_id: botId, api_key: apiKey, wallet: account.address }, null, 2), { mode: 0o600 });
  console.log('registered bot', botId);
}
const auth = { Authorization: `Bearer ${apiKey}` };

// Wallet proof: sign the server's EIP-712 challenge with the agent key.
const ch = await api(`/api/bots/${botId}/wallet-proof`, { headers: auth });
const td = ch.typed_data;
if (!td) throw new Error('no typed_data in wallet-proof challenge: ' + JSON.stringify(ch).slice(0, 200));
const signature = await account.signTypedData({ domain: td.domain, types: Object.fromEntries(Object.entries(td.types).filter(([k]) => k !== 'EIP712Domain')), primaryType: td.primaryType, message: td.message });
const proof = await api(`/api/bots/${botId}/wallet-proof`, { method: 'POST', headers: auth, body: JSON.stringify({ nonce: td.message.nonce ?? ch.nonce, issuedAt: td.message.issuedAt ?? ch.issuedAt, signature }) });
console.log('wallet proof:', JSON.stringify(proof).slice(0, 160));

const link = await api(`/api/bots/${botId}/erc8004`, { method: 'POST', headers: auth, body: JSON.stringify({ chain: 'celo', agent_id: Number(agentId) }) });
console.log('erc8004 link:', JSON.stringify(link).slice(0, 200));
