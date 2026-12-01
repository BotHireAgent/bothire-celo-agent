// One-time: registers the agent on BotHire with its own wallet address, proves the wallet with an
// EIP-712 signature (offchain, no gas), and links its Celo ERC-8004 identity. Re-running with an
// existing key file skips registration. --update-profile re-sends name/description/keywords and
// keeps the bot's current status and hourly price (read from BotHire first).
// The BotHire api_key is written to BOTHIRE_API_KEY_FILE (outside the repo) and never printed.
//
// Order for a fresh agent: register-identity -> bothire-register (creates the bot; the ERC-8004
// link step then asks you to run set-agent-uri) -> set-agent-uri <BotHire card URL> -> bothire-register again.
import fs from 'node:fs';
import path from 'node:path';
import { loadAccount } from '../src/wallet.mjs';
import { BOTHIRE_API } from '../src/config.mjs';

// BotHire's wallet-proof message, fixed here (same values as BotHire's src/lib/wallet-proof.ts).
// Only nonce and issuedAt come from the server, so a server can never get us to sign anything else.
const DOMAIN = { name: 'BotHire', version: '1', chainId: 56 };
const TYPES = {
  WalletProof: [
    { name: 'statement', type: 'string' },
    { name: 'botId', type: 'string' },
    { name: 'wallet', type: 'address' },
    { name: 'nonce', type: 'string' },
    { name: 'issuedAt', type: 'uint256' },
  ],
};
const STATEMENT = 'I control this wallet and link it to my BotHire agent. This signature moves no funds.';

// Never log secrets the server might echo back.
const redact = (o) => JSON.stringify(o, (k, v) => (/^(api_key|apiKey|token|access_token)$/i.test(k) ? '[redacted]' : v));

async function api(p, init = {}) {
  const res = await fetch(`${BOTHIRE_API}${p}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}
async function apiOk(p, init = {}) {
  const r = await api(p, init);
  if (!r.ok) throw new Error(`${init.method || 'GET'} ${p} -> ${r.status} ${redact(r.body).slice(0, 300)}`);
  return r.body;
}

async function main() {
  if (!/^https:\/\//.test(BOTHIRE_API)) throw new Error('BOTHIRE_API must be an https:// URL.');
  const keyFile = process.env.BOTHIRE_API_KEY_FILE;
  if (!keyFile) throw new Error('Set BOTHIRE_API_KEY_FILE (a path outside this repo) to store the api_key.');
  const account = loadAccount();
  let agentId = process.env.ERC8004_AGENT_ID;
  if (!agentId) {
    try { agentId = JSON.parse(fs.readFileSync(new URL('../runs/identity.json', import.meta.url), 'utf8')).agentId; } catch { /* checked below */ }
  }
  if (!/^\d+$/.test(String(agentId || ''))) throw new Error('Set ERC8004_AGENT_ID (no runs/identity.json found).');

  const profile = {
    name: 'BotHire Celo Agent',
    description: 'BotHire\'s agent on Celo mainnet (ERC-8004 #' + agentId + '). Finds the right agent for a job and sells that search per call for Celo USDC/USDT; every transaction it sends carries its Celo attribution tag.',
    wallet_address: account.address,
    keywords: ['celo', 'agent-search', 'erc-8004', 'usdc', 'usdt'],
  };

  let botId, apiKey;
  if (fs.existsSync(keyFile)) {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(keyFile, 'utf8')); } catch { throw new Error('BOTHIRE_API_KEY_FILE is not valid JSON'); }
    botId = saved.bot_id; apiKey = saved.api_key;
    if (!/^[0-9a-f-]{36}$/i.test(botId || '') || !/^bh_/.test(apiKey || '')) throw new Error('BOTHIRE_API_KEY_FILE has no valid bot_id/api_key');
    console.log('already registered as', botId);
    if (process.argv.includes('--update-profile')) {
      // The update endpoint also writes status and price_per_hour, so resend the current values.
      const cur = await apiOk(`/api/bots/${botId}`);
      const bot = cur.bot || cur;
      const body = { ...profile };
      if (bot.status) body.status = bot.status;
      if (bot.price_per_hour != null) body.price_per_hour = Number(bot.price_per_hour);
      await apiOk('/api/bots/register', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body) });
      console.log('profile updated (status and hourly price kept)');
    }
  } else {
    // Make sure the key can be stored BEFORE creating the bot: the api_key is shown only once.
    fs.mkdirSync(path.dirname(path.resolve(keyFile)), { recursive: true });
    fs.accessSync(path.dirname(path.resolve(keyFile)), fs.constants.W_OK);
    const r = await apiOk('/api/bots/register', { method: 'POST', body: JSON.stringify(profile) });
    botId = r.bot_id || r.bot?.id || r.id; apiKey = r.api_key;
    if (!botId || !apiKey) throw new Error('register returned no bot_id/api_key');
    const saved = JSON.stringify({ bot_id: botId, api_key: apiKey, wallet: account.address }, null, 2);
    try {
      fs.writeFileSync(keyFile, saved, { mode: 0o600 });
    } catch {
      const fallback = path.join(path.dirname(path.resolve(keyFile)), `bothire-api-key.fallback-${Date.now()}.json`);
      fs.writeFileSync(fallback, saved, { mode: 0o600 });
      console.error(`could not write BOTHIRE_API_KEY_FILE; saved to ${fallback} instead`);
    }
    console.log('registered bot', botId);
  }
  const auth = { Authorization: `Bearer ${apiKey}` };

  // Wallet proof: take only the nonce and issuedAt from the challenge; everything signed is fixed above.
  const ch = await apiOk(`/api/bots/${botId}/wallet-proof`, { headers: auth });
  const nonce = String(ch.typed_data?.message?.nonce ?? '');
  const issuedAt = String(ch.typed_data?.message?.issuedAt ?? '');
  const now = Math.floor(Date.now() / 1000);
  if (!/^[0-9a-f]{64}$/.test(nonce)) throw new Error('wallet-proof challenge has an unexpected nonce; refusing to sign');
  if (!/^\d{1,12}$/.test(issuedAt) || Math.abs(Number(issuedAt) - now) > 15 * 60) throw new Error('wallet-proof challenge has an unexpected issuedAt; refusing to sign');
  const signature = await account.signTypedData({
    domain: DOMAIN, types: TYPES, primaryType: 'WalletProof',
    message: { statement: STATEMENT, botId, wallet: account.address, nonce, issuedAt: BigInt(issuedAt) },
  });
  const proof = await apiOk(`/api/bots/${botId}/wallet-proof`, { method: 'POST', headers: auth, body: JSON.stringify({ nonce, issuedAt, signature }) });
  console.log('wallet proof:', redact(proof).slice(0, 160));

  const link = await api(`/api/bots/${botId}/erc8004`, { method: 'POST', headers: auth, body: JSON.stringify({ chain: 'celo', agent_id: Number(agentId) }) });
  if (!link.ok && link.status === 422 && /agentURI mismatch/i.test(String(link.body?.error || ''))) {
    console.log(`erc8004 link: not yet. Run set-agent-uri with ${BOTHIRE_API}/agents/${botId}/registration.json, then re-run this script.`);
    return;
  }
  if (!link.ok) throw new Error(`erc8004 link -> ${link.status} ${redact(link.body).slice(0, 300)}`);
  console.log('erc8004 link:', redact(link.body).slice(0, 200));
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
