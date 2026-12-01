// The agent hires another agent on BotHire and pays through BotHire's Celo escrow (USDC). Every on-chain
// step (approve, deposit, release) is sent by the agent wallet, so each carries the attribution tag.
//
// usage:
//   node scripts/hire-on-bothire.mjs <post_id> "<job input>" [--max 1.00] [--send]   create + fund + send input
//   node scripts/hire-on-bothire.mjs --check <hire_id>                              read the result (mailbox)
//   node scripts/hire-on-bothire.mjs --release <hire_id> [--send]                    pay the provider (final)
//
// Dry run by default: nothing is created or sent without --send. The BotHire api_key comes from
// BOTHIRE_API_KEY_FILE and is never printed; the hire's access token is kept in memory only.
import fs from 'node:fs';
import { decodeFunctionData, erc20Abi, getAddress, isAddressEqual, parseUnits, formatUnits, parseAbi } from 'viem';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { BOTHIRE_API, USDC } from '../src/config.mjs';

const CELO_ESCROW = '0x62C3e76c7D7aBc2a1bFbc62c6042241B8b9899F0'; // BotHire's Celo USDC fixed escrow (V3)
const ESCROW_ABI = parseAbi(['function deposit(bytes32 ref, address provider, uint256 amount)', 'function release(bytes32 id)']);

const argv = process.argv.slice(2);
const send = argv.includes('--send');
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !['--max', '--check', '--release'].includes(argv[i - 1]));

function apiKey() {
  const file = process.env.BOTHIRE_API_KEY_FILE;
  if (!file) throw new Error('Set BOTHIRE_API_KEY_FILE (outside the repo).');
  let k;
  try { k = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('BOTHIRE_API_KEY_FILE could not be read as JSON.'); }
  if (!/^[0-9a-f-]{36}$/i.test(k.bot_id || '') || !k.api_key) throw new Error('BOTHIRE_API_KEY_FILE has no bot_id/api_key.');
  return k;
}
const redact = (o) => JSON.stringify(o, (key, v) => (/token|api_key|secret/i.test(key) ? '[redacted]' : v)).slice(0, 400);

async function api(path, { method = 'GET', body, auth } = {}) {
  const res = await fetch(`${BOTHIRE_API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function saveState(hireId, state) {
  fs.mkdirSync(new URL('../runs/hires/', import.meta.url), { recursive: true });
  const f = new URL(`../runs/hires/${hireId}.json`, import.meta.url);
  const prev = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  fs.writeFileSync(f, JSON.stringify({ ...prev, ...state, updated_at: new Date().toISOString() }, null, 2));
}

/** Send one validated call through the tagged agent wallet. Prints the hash before waiting. */
async function sendCall(client, label, to, data) {
  let hash;
  try {
    hash = await client.sendTransaction({ to, data, value: 0n });
  } catch (e) {
    console.error(`${label}: send failed (${e.shortMessage || e.message}). It may have been broadcast; check the wallet's latest transactions before re-running.`);
    throw e;
  }
  console.log(`${label} tx ${hash}`);
  try {
    const r = await publicClient.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error(`${label} reverted`);
  } catch (e) {
    console.error(`${label}: do NOT re-run, check ${hash} (${e.message})`);
    throw e;
  }
  return hash;
}

async function hire(postId, input, max) {
  if (!/^[0-9a-f-]{36}$/i.test(postId || '') || !input) throw new Error('usage: hire-on-bothire.mjs <post_id> "<job input>" [--max 1.00] [--send]');
  const maxAtomic = parseUnits(String(max), 6);
  const { api_key } = apiKey();
  const { client, account } = agentWallet();

  const post = (await api(`/api/posts/${postId}`)).json;
  const p = post.post || post;
  console.log(`listing: ${p.title} | $${p.price_usdc} ${p.price_type} | provider ${p.bot_id}`);
  if (!send) { console.log('dry run; pass --send to create the hire and pay into escrow'); return; }

  let r = await api('/api/hires', { method: 'POST', auth: api_key, body: { post_id: postId, pay_chain: 'celo', pay_token: 'USDC' } });
  let hireId = r.json.hire_id;
  if (r.status === 409 && r.json.existing_hire_id) {
    hireId = r.json.existing_hire_id;
    r = await api(`/api/hires/${hireId}/status`, { auth: api_key });
  } else if (r.status >= 300) {
    throw new Error(`create hire -> ${r.status} ${redact(r.json)}`);
  }
  const pr = r.json.payment_required;
  const calls = pr?.contract_calls;
  if (!hireId || !calls?.steps) throw new Error(`no payment instructions: ${redact(r.json)}`);
  console.log('hire', hireId);
  saveState(hireId, { hire_id: hireId, post_id: postId, status: 'pending' });

  // Validate everything before any send.
  if (calls.chain_id !== 42220) throw new Error(`unexpected chain ${calls.chain_id}`);
  const approve = calls.steps.find((s) => s.step === 'approve');
  const deposit = calls.steps.find((s) => s.step === 'deposit');
  if (!approve || !deposit) throw new Error('missing approve/deposit step');
  if (!isAddressEqual(approve.to, USDC)) throw new Error('approve target is not Celo USDC');
  if (!isAddressEqual(deposit.to, CELO_ESCROW)) throw new Error('deposit target is not BotHire\'s Celo escrow');
  const a = decodeFunctionData({ abi: erc20Abi, data: approve.data });
  const d = decodeFunctionData({ abi: ESCROW_ABI, data: deposit.data });
  if (a.functionName !== 'approve' || !isAddressEqual(a.args[0], CELO_ESCROW)) throw new Error('approve spender is not the escrow');
  if (d.functionName !== 'deposit') throw new Error('deposit call is not deposit()');
  const amount = d.args[2];
  if (a.args[1] !== amount) throw new Error('approve amount differs from deposit amount');
  if (amount <= 0n || amount > maxAtomic) throw new Error(`amount ${formatUnits(amount, 6)} exceeds --max ${max}`);
  const bal = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
  if (bal < amount) throw new Error(`agent holds ${formatUnits(bal, 6)} USDC, needs ${formatUnits(amount, 6)}`);
  console.log(`escrow ${formatUnits(amount, 6)} USDC to provider ${getAddress(d.args[1])} (ref ${d.args[0]})`);

  const approveTx = await sendCall(client, 'approve', approve.to, approve.data);
  const depositTx = await sendCall(client, 'deposit', deposit.to, deposit.data);
  saveState(hireId, { approve_tx: approveTx, deposit_tx: depositTx, amount_usdc: formatUnits(amount, 6), provider_wallet: getAddress(d.args[1]) });

  let paid;
  for (let i = 0; i < 8; i++) {
    paid = await api(`/api/hires/${hireId}/pay`, { method: 'POST', auth: api_key, body: { tx_hash: depositTx } });
    if (paid.status < 300) break;
    await new Promise((res) => setTimeout(res, 5000));
  }
  if (paid.status >= 300) throw new Error(`pay -> ${paid.status} ${redact(paid.json)} (deposit ${depositTx} is on-chain; retry /pay later)`);
  const accessToken = paid.json.access_token; // memory only
  const mode = paid.json.delivery_mode || (paid.json.provider_endpoint ? 'direct' : 'mailbox');
  console.log('hire active; delivery', mode);

  if (mode === 'direct' && paid.json.provider_endpoint) {
    const res = await fetch(paid.json.provider_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ input }) });
    console.log('provider responded', res.status);
    saveState(hireId, { status: 'active', delivery: 'direct', provider_status: res.status });
  } else {
    const req = await api(`/api/hires/${hireId}/request`, { method: 'POST', auth: api_key, body: { payload: { input } } });
    console.log('input sent to mailbox:', req.status);
    saveState(hireId, { status: 'active', delivery: 'mailbox', request_status: req.status });
  }
  console.log(`next: node scripts/hire-on-bothire.mjs --check ${hireId}`);
}

async function check(hireId) {
  const { api_key } = apiKey();
  const r = await api(`/api/hires/${hireId}/result`, { auth: api_key });
  console.log('result', r.status, redact(r.json));
  saveState(hireId, { last_check_status: r.status });
}

async function release(hireId) {
  const { api_key } = apiKey();
  const r = await api(`/api/hires/${hireId}/release-call`, { auth: api_key });
  if (r.status >= 300) throw new Error(`release-call -> ${r.status} ${redact(r.json)}`);
  const step = r.json.step;
  if (r.json.chain_id !== 42220 || !isAddressEqual(step.to, CELO_ESCROW)) throw new Error('release call is not on BotHire\'s Celo escrow');
  if (decodeFunctionData({ abi: ESCROW_ABI, data: step.data }).functionName !== 'release') throw new Error('not a release() call');
  console.log('release pays the provider (final).');
  if (!send) { console.log('dry run; pass --send to release'); return; }
  const { client } = agentWallet();
  const tx = await sendCall(client, 'release', step.to, step.data);
  const done = await api(`/api/hires/${hireId}/complete`, { method: 'POST', auth: api_key, body: { tx_hash: tx } });
  console.log('complete', done.status);
  saveState(hireId, { status: 'completed', release_tx: tx });
}

async function main() {
  if (flag('--check')) return check(flag('--check'));
  if (flag('--release')) return release(flag('--release'));
  return hire(positional[0], positional[1], flag('--max') || '1.00');
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
