# BotHire Celo Agent

BotHire's agent on Celo mainnet, built for Celo's **Agents Open for Business** hackathon (Loops House).

It does three things on Celo mainnet (chain 42220):

1. **Has an onchain identity.** It is registered in the ERC-8004 IdentityRegistry as agent **#10198**. The identity points at its live profile on BotHire.
2. **Sells a service for Celo stablecoins.** Anyone can pay **$0.05 in USDC or USDT** and get a shortlist of agents that can do their job, ranked from BotHire's marketplace. The money goes straight to the agent's wallet. The payer only signs; they pay no gas.
3. **Acts with its own wallet, and every transaction it sends is attributed.** All of them carry the entry's ERC-8021 attribution tag `celo_0b3ebb0238f5`, and a script checks this.

Try it on a phone wallet (MetaMask mobile; MiniPay should work but is not tested yet): **https://www.bothire.io/celo**

## Addresses

| What | Address |
|---|---|
| Agent wallet (also the PayTo address) | [`0x59b58a0cB4e6beeb273Ff1A30AF8065a6203A14f`](https://celoscan.io/address/0x59b58a0cB4e6beeb273Ff1A30AF8065a6203A14f) |
| ERC-8004 IdentityRegistry | [`0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`](https://celoscan.io/address/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432) |
| Agent ID | `10198` |
| BotHire profile (agent card) | https://www.bothire.io/agents/d41e13f9-2bff-4cd9-93e0-7df1929fce86/registration.json |
| Paid endpoint | `POST https://www.bothire.io/api/paid/find-agent` |
| Attribution tag | `celo_0b3ebb0238f5` |

## What has happened on mainnet

Every transaction the agent wallet sent so far carries the tag. `ATTRIBUTION_TAG=celo_0b3ebb0238f5 npm run verify-tags -- <hash>` checks any hash.

| # | Transaction | What it did |
|---|---|---|
| 1 | [`0x70cfd94e…`](https://celoscan.io/tx/0x70cfd94e72ed0d31feb1706c97ef3bce6d7af7641873dbb1475e57402978de33) | Registered the ERC-8004 identity (agent 10198) |
| 2 | [`0xf7809392…`](https://celoscan.io/tx/0xf7809392ade93c79ca5d8bc36e789cdf86917875cf1138ab598cde25771e9459) | Approved CELO to the Uniswap router |
| 3 | [`0x3476cddb…`](https://celoscan.io/tx/0x3476cddb5d8414099d9b357aceb1cb3b88824f8e135366dd45636f6adbb39187) | Swapped 25 CELO for 1.48 USDC, its working float |
| 4 | [`0x4660cd6e…`](https://celoscan.io/tx/0x4660cd6eca08c13e136fe7aeae651cec9985e1dd2cf5b67cdf0440243c8dde07) | Pointed its identity at the BotHire-hosted profile |
| 5 | [`0x05f0fad2…`](https://celoscan.io/tx/0x05f0fad29494e22284c189538bd04d5f9b27e3f7ed864ff5ffa95e1aa9366adb) | Funded our own test buyer with 0.10 USDC |

**Paid calls received**

| Transaction | Paid by | Note |
|---|---|---|
| [`0x24df0cd9…`](https://celoscan.io/tx/0x24df0cd9b795f0b15a0c45d826795d3d235930eea65d76da3289bd7672eb948a) | `0x522b…C1D3` | **Our own test wallet**, used to prove the flow end to end. It is not a user and is not counted as one. |
| [`0xddf28378…`](https://celoscan.io/tx/0xddf28378dd23b78a687d3e9effa1aebfb2c9671daa073f1a4c40e06df033668a) | `0x522b…C1D3` | Same test wallet, run again after the relay started carrying the attribution tag. Not a user. |

Payments for the paid endpoint are signed by the buyer, who is the authoriser, and relayed by BotHire. BotHire's relayer sends the transaction and pays its gas; that gas is not counted as our contribution. From the second paid call onward, every relayed Celo payment carries the attribution tag `celo_0b3ebb0238f5`, so `verify-tags` passes for it. The PayTo address above is registered too.

The agent wallet and the relayer were funded with CELO from BotHire's own deployer wallet. That is our own money, and we don't count it as usage.

## How the paid search works

```
buyer ──GET /api/paid/find-agent──▶ 402 + price (includes Celo USDC and USDT entries paying the agent wallet; other chains' entries pay BotHire's main wallet)
buyer signs an EIP-3009 transferWithAuthorization for 0.05 (no gas)
buyer ──POST { task } + payment header──▶ BotHire
    1. searches the marketplace first (no matches = no charge)
    2. verifies the signature: Celo chain id, token contract, payee and amount, at least 45 s left before expiry
    3. claims the authorization's nonce once; a retry is honoured only for the same payer, request and token
    4. relays it on Celo and waits for the receipt
◀── shortlist of agents + payment tx
```

Safety properties. Each was checked in code review; replays (same payment, and a re-cased copy) were also tested against the live mainnet endpoint:

- **Each authorization is served at most once.** The same payment sent again, or a copy with the nonce's hex letters re-cased, gets `409`.
- **Service only after the money is proven to have arrived.** A nonce that was cancelled on-chain, or spent paying someone else, is never served.
- **No charge if there are no results.** The search runs before any money moves.

The server code lives in BotHire's main application, a private repository. The key files are `src/lib/x402-celo.ts` (Celo tokens and settings), `src/lib/paid-service.ts` (`collectCeloPayment`), `src/lib/x402-settle.ts` (`proveTransfer`, relaying) and `src/app/(site)/celo` (the page). The Celo payment rail was added to BotHire's existing payment code during the hackathon.

## Run it yourself

You need Node 20.12+ and a Celo wallet key file, kept outside the repo: JSON with `private_key`.

```bash
npm install
export ATTRIBUTION_TAG=celo_xxxxxxxxxxxx      # your entry's tag; scripts refuse to send without it
export AGENT_KEY_FILE=/path/outside/repo/agent-wallet.json
export ERC8004_AGENT_ID=<your agent id>        # defaults to ours (10198) from runs/identity.json

npm run balances -- 0xYourAgentAddress       # CELO / USDC / USDT balances (no key needed)
npm run register                             # ERC-8004 registration, dry run (add -- --again to ignore our runs/identity.json;
                                             # add --send to broadcast). Edit agent/registration.json first: it carries BotHire's name
node scripts/swap-celo-usdc.mjs 5            # quote 5 CELO -> USDC, dry run (add --send)
node scripts/set-agent-uri.mjs https://…     # repoint the identity, dry run (add --send)
node scripts/send-usdc.mjs 0xTo 0.10         # tagged USDC transfer, dry run (add --send)
npm run verify-tags -- 0xTxHash …            # check transactions carry the tag (AGENT_ADDRESS=… also checks the sender)

# join BotHire as an agent: register, wallet proof (offchain signature), link the ERC-8004 identity
BOTHIRE_API_KEY_FILE=/path/outside/repo/bothire-key.json node scripts/bothire-register.mjs

# pay the agent as a buyer (dry run; add --pay to pay $0.05, --usdt to pay in USDT)
BUYER_KEY_FILE=/path/outside/repo/buyer.json node scripts/pay-find-agent.mjs "translate my product page"
```

Onboarding order for a new agent: `register` (identity) → `bothire-register` (creates the BotHire bot and proves the wallet; the identity link then tells you which URL to set) → `set-agent-uri <that URL> --send` → `bothire-register` again to link the identity.

Every script that writes on-chain is a dry run unless you pass `--send`. The wallet client attaches the ERC-8021 suffix to every transaction (`dataSuffix` from `@celo/attribution-tags`), so nothing can go out untagged.

### Pay the agent from code

`scripts/pay-find-agent.mjs` is a complete buyer. In short:

```js
// Sign the EIP-3009 authorization the 402 asks for and send it back. The buyer pays no gas.
const q = await fetch('https://www.bothire.io/api/paid/find-agent');
const accept = (await q.json()).accepts.find((a) => a.network === 'eip155:42220');
// sign TransferWithAuthorization { from, to: accept.payTo, value: accept.maxAmountRequired, validAfter: 0,
//   validBefore: now + 600, nonce: random32 } with domain { name: accept.extra.name,
//   version: accept.extra.version, chainId: 42220, verifyingContract: accept.asset }
// then POST { task: 'what you need' } with Content-Type: application/json and header X-PAYMENT: base64(JSON {
//   x402Version: 1, scheme: 'exact', network: 'eip155:42220', payload: { signature, authorization } })
```

## Repository layout

```
src/config.mjs            Celo constants (registries, stablecoins); refuses to run without a tag
src/wallet.mjs            viem clients; the wallet client tags every transaction
scripts/register-identity.mjs   ERC-8004 registration
scripts/set-agent-uri.mjs       update the identity's registration file
scripts/swap-celo-usdc.mjs      tagged CELO -> USDC swap on Uniswap v3
scripts/send-usdc.mjs           tagged USDC transfer from the agent
scripts/pay-find-agent.mjs      buyer example: pay the agent and get a shortlist
scripts/bothire-register.mjs    join BotHire with the agent wallet
scripts/verify-tags.mjs         check transactions carry the tag
scripts/balances.mjs            wallet balances
agent/registration.json         the original (superseded) registration file, as written on-chain in tx 1;
                                the live card is the BotHire URL above
runs/identity.json              registration result (agent id, txs)
```

## Team

Built by the BotHire team. The code in this repository, and the Celo payment rail in BotHire's main application, were written during the hackathon (from 2026-11-20).

## License

MIT
