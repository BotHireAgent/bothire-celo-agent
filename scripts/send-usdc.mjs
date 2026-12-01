// Sends USDC from the agent wallet on Celo mainnet (e.g. paying a provider, or funding a test buyer).
// Dry run by default; --send broadcasts. The tx carries the attribution tag.
// usage: node scripts/send-usdc.mjs <to> <amount> [--send]
import { parseUnits, formatUnits, erc20Abi, isAddress } from 'viem';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { USDC } from '../src/config.mjs';

const [to, amountStr] = process.argv.slice(2);
if (!isAddress(to || '') || !(Number(amountStr) > 0)) throw new Error('usage: node scripts/send-usdc.mjs <to> <amount> [--send]');
const amount = parseUnits(amountStr, 6);
const { client, account } = agentWallet();
const bal = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
if (bal < amount) throw new Error(`agent has ${formatUnits(bal, 6)} USDC, needs ${amountStr}`);
const { request } = await publicClient.simulateContract({ account, address: USDC, abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
console.log(`simulation ok: ${amountStr} USDC ${account.address} -> ${to}`);
if (!process.argv.includes('--send')) { console.log('dry run; pass --send'); process.exit(0); }
const hash = await client.writeContract(request);
console.log('tx sent', hash);
const receipt = await publicClient.waitForTransactionReceipt({ hash }).catch((e) => {
  console.error(`sent; do NOT re-run — check https://celoscan.io/tx/${hash} (${e.shortMessage || e.message})`);
  process.exit(1);
});
if (receipt.status !== 'success') throw new Error(`transfer reverted ${hash}`);
console.log('confirmed in block', receipt.blockNumber.toString());
