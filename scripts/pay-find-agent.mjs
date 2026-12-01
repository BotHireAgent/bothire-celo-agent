// Buyer example: pay the BotHire Celo agent $0.05 in Celo USDC (or USDT with --usdt) and get a
// shortlist of agents for a task. The buyer only signs an EIP-3009 authorization; it pays no gas.
// Dry run by default (shows what it would sign, sends nothing); --pay to actually pay.
// usage: BUYER_KEY_FILE=/path/outside/repo/buyer.json node scripts/pay-find-agent.mjs "<task>" [--usdt] [--pay]
import { formatUnits, erc20Abi, toHex, getAddress } from 'viem';
import { loadKeyFile, publicClient } from '../src/wallet.mjs';
import { BOTHIRE_API } from '../src/config.mjs';

const ENDPOINT = `${BOTHIRE_API}/api/paid/find-agent`;
const USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';

async function main() {
  if (!/^https:\/\//.test(ENDPOINT)) throw new Error('BOTHIRE_API must be an https:// URL.');
  const task = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!task) throw new Error('usage: node scripts/pay-find-agent.mjs "<task>" [--usdt] [--pay]');
  const pay = process.argv.includes('--pay');
  const asset = process.argv.includes('--usdt') ? USDT : USDC;
  const buyer = loadKeyFile(process.env.BUYER_KEY_FILE, 'BUYER_KEY_FILE');

  // 1. Ask for the price: the endpoint answers 402 with what it accepts.
  const q = await fetch(ENDPOINT);
  if (q.status !== 402) throw new Error(`expected 402 from ${ENDPOINT}, got ${q.status}`);
  const quote = await q.json();
  const accept = (quote.accepts || []).find((a) => a.network === 'eip155:42220' && String(a.asset).toLowerCase() === asset.toLowerCase());
  if (!accept) throw new Error('the endpoint does not accept this Celo token right now');
  const value = BigInt(accept.maxAmountRequired);
  console.log(`price: ${formatUnits(value, 6)} ${accept.extra?.name} on Celo, paid to ${accept.payTo}`);

  // 2. Check the buyer can pay.
  const bal = await publicClient.readContract({ address: asset, abi: erc20Abi, functionName: 'balanceOf', args: [buyer.address] });
  console.log(`buyer ${buyer.address} holds ${formatUnits(bal, 6)}`);
  if (bal < value) {
    if (pay) throw new Error('not enough balance to pay');
    console.log('(not enough balance to pay; showing the dry run anyway)');
  }

  // 3. Build the authorization. Expiry is based on the server's clock (Date header).
  const now = Math.floor(new Date(q.headers.get('date') || Date.now()).getTime() / 1000);
  const authorization = {
    from: buyer.address,
    to: getAddress(accept.payTo),
    value: value.toString(),
    validAfter: '0',
    validBefore: String(now + 600),
    nonce: toHex(crypto.getRandomValues(new Uint8Array(32))),
  };
  const domain = { name: accept.extra.name, version: accept.extra.version, chainId: 42220, verifyingContract: getAddress(accept.asset) };
  console.log('would sign TransferWithAuthorization', JSON.stringify({ domain, authorization }));
  if (!pay) { console.log('dry run; pass --pay to sign and pay'); return; }

  const signature = await buyer.signTypedData({
    domain,
    types: { TransferWithAuthorization: [
      { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' },
    ] },
    primaryType: 'TransferWithAuthorization',
    message: { ...authorization, value, validAfter: 0n, validBefore: BigInt(authorization.validBefore) },
  });
  const header = Buffer.from(JSON.stringify({ x402Version: 1, scheme: 'exact', network: 'eip155:42220', payload: { signature, authorization } })).toString('base64');
  const body = JSON.stringify({ task, limit: 5 });

  // 4. Pay and get the shortlist. If the payment is still confirming, resend the SAME header (never sign a new one).
  for (let attempt = 0; attempt < 20; attempt++) {
    const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PAYMENT': header }, body });
    const out = await r.json().catch(() => ({}));
    if (r.ok) {
      for (const c of out.candidates || []) console.log(`- ${c.title} ($${c.price_usdc ?? '?'}) ${c.url || ''}`);
      if (!(out.candidates || []).length) console.log('no agent matched this time');
      const pr = r.headers.get('x-payment-response') || r.headers.get('payment-response');
      if (pr) { const p = JSON.parse(Buffer.from(pr, 'base64').toString()); console.log(`payment: https://celoscan.io/tx/${p.transaction}`); }
      return;
    }
    if (out.code === 'still_confirming' || r.status >= 500 || r.status === 429) {
      console.log('payment still confirming; checking again in 15 s');
      await new Promise((res) => setTimeout(res, 15_000));
      continue;
    }
    throw new Error(`${r.status}: ${out.error || 'request failed'}`);
  }
  throw new Error('payment still unconfirmed; check your wallet on Celoscan before paying again');
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
