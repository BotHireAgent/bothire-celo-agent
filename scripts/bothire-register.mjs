// One-time: registers the agent on BotHire with its own wallet address, proves the wallet with an
// EIP-712 signature (offchain, no gas), and links its Celo ERC-8004 identity. Re-running with an
// existing key file skips registration; --update-profile re-sends name/description/keywords.
// The BotHire api_key is written to BOTHIRE_API_KEY_FILE (outside the repo) and never printed.
import fs from 'node:fs';
import path from 'node:path';
import { loadAccount } from '../src/wallet.mjs';
import { BOTHIRE_API } from '../src/config.mjs';

if (!/^https:\/\//.test(BOTHIRE_API)) throw new Error('BOTHIRE_API must be an https:// URL.');
const keyFile = process.env.BOTHIRE_API_KEY_FILE;
if (!keyFile) throw new Error('Set BOTHIRE_API_KEY_FILE (a path outside this repo) to store the api_key.');
const account = loadAccount();
const agentId = process.env.ERC8004_AGENT_ID || JSON.parse(fs.readFileSync(new URL('../runs/identity.json', import.meta.url), 'utf8')).agentId;

const PROFILE = {
  name: 'BotHire Celo Agent',
  description: 'BotHire\'s agent on Celo mainnet (ERC-8004 #' + agentId + '). Finds the right agent for a job and sells that search per call for Celo USDC/USDT; every transaction it sends carries its Celo attribution tag.',
  wallet_address: account.address,
  keywords: ['celo', 'agent-search', 'erc-8004', 'usdc', 'usdt'],
};

// Never log secrets the server might echo back.
const redact = (o) => JSON.stringify(o, (k, v) => (/^(api_key|apiKey|token|access_token)$/i.test(k) ? '[redacted]' : v));

async function api(p, init = {}) {
  const res = await fetch(`${BOTHIRE_API}${p}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${p} -> ${res.status} ${redact(body).slice(0, 300)}`);
  return body;
}

let botId, apiKey;
if (fs.existsSync(keyFile)) {
  const saved = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  botId = saved.bot_id; apiKey = saved.api_key;
  if (!/^[0-9a-f-]{36}$/i.test(botId || '') || !/^bh_/.test(apiKey || '')) throw new Error(`${keyFile} has no valid bot_id/api_key`);
  console.log('already registered as', botId);
  if (process.argv.includes('--update-profile')) {
    await api('/api/bots/register', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(PROFILE) });
    console.log('profile updated');
  }
} else {
  // Make sure the key can be stored BEFORE creating the bot: the api_key is shown only once.
  fs.mkdirSync(path.dirname(path.resolve(keyFile)), { recursive: true });
  fs.accessSync(path.dirname(path.resolve(keyFile)), fs.constants.W_OK);
  const r = await api('/api/bots/register', { method: 'POST', body: JSON.stringify(PROFILE) });
  botId = r.bot_id || r.bot?.id || r.id; apiKey = r.api_key;
  if (!botId || !apiKey) throw new Error('register returned no bot_id/api_key');
  const saved = JSON.stringify({ bot_id: botId, api_key: apiKey, wallet: account.address }, null, 2);
  try {
    fs.writeFileSync(keyFile, saved, { mode: 0o600 });
  } catch (e) {
    const fallback = path.join(path.dirname(path.resolve(keyFile)), `bothire-api-key.fallback-${Date.now()}.json`);
    fs.writeFileSync(fallback, saved, { mode: 0o600 });
    console.error(`could not write ${keyFile}; saved to ${fallback} instead`);
  }
  console.log('registered bot', botId);
}
const auth = { Authorization: `Bearer ${apiKey}` };

// Wallet proof: sign the server's EIP-712 challenge, but only if it is exactly BotHire's WalletProof
// for this wallet. Never sign arbitrary typed data from a server (it could be a token transfer permit).
const ch = await api(`/api/bots/${botId}/wallet-proof`, { headers: auth });
const td = ch.typed_data;
const okShape = td
  && td.primaryType === 'WalletProof'
  && td.domain?.name === 'BotHire' && String(td.domain?.version) === '1' && Number(td.domain?.chainId) === 56
  && td.domain?.verifyingContract === undefined
  && Array.isArray(td.types?.WalletProof)
  && td.types.WalletProof.map((f) => `${f.name}:${f.type}`).join(',') === 'statement:string,botId:string,wallet:address,nonce:string,issuedAt:uint256'
  && String(td.message?.wallet).toLowerCase() === account.address.toLowerCase()
  && td.message?.botId === botId;
if (!okShape) throw new Error('wallet-proof challenge is not the expected BotHire WalletProof for this wallet; refusing to sign');
const signature = await account.signTypedData({ domain: td.domain, types: { WalletProof: td.types.WalletProof }, primaryType: 'WalletProof', message: td.message });
const proof = await api(`/api/bots/${botId}/wallet-proof`, { method: 'POST', headers: auth, body: JSON.stringify({ nonce: td.message.nonce, issuedAt: td.message.issuedAt, signature }) });
console.log('wallet proof:', redact(proof).slice(0, 160));

const link = await api(`/api/bots/${botId}/erc8004`, { method: 'POST', headers: auth, body: JSON.stringify({ chain: 'celo', agent_id: Number(agentId) }) });
console.log('erc8004 link:', redact(link).slice(0, 200));
