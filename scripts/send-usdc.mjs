// Sends USDC from the agent wallet on Celo mainnet (e.g. paying a provider, or funding a test buyer).
// Dry run by default; --send broadcasts. The tx carries the attribution tag.
// usage: node scripts/send-usdc.mjs <to> <amount> [--send]
import { parseUnits, formatUnits, erc20Abi, isAddress, zeroAddress } from 'viem';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { USDC } from '../src/config.mjs';

async function main() {
  const [to, amountStr] = process.argv.slice(2);
  const usage = 'usage: node scripts/send-usdc.mjs <to> <amount, up to 6 decimals> [--send]';
  if (!isAddress(to || '') || !/^\d+(\.\d{1,6})?$/.test(amountStr || '')) throw new Error(usage);
  const amount = parseUnits(amountStr, 6);
  if (amount <= 0n) throw new Error(usage);
  if (to.toLowerCase() === zeroAddress) throw new Error('refusing to send to the zero address');
  const { client, account } = agentWallet();
  if (to.toLowerCase() === account.address.toLowerCase()) throw new Error('refusing to send to the agent itself');
  const bal = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] });
  if (bal < amount) throw new Error(`agent has ${formatUnits(bal, 6)} USDC, needs ${amountStr}`);
  const { request } = await publicClient.simulateContract({ account, address: USDC, abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
  console.log(`simulation ok: ${formatUnits(amount, 6)} USDC ${account.address} -> ${to}`);
  if (!process.argv.includes('--send')) { console.log('dry run; pass --send'); return; }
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
  if (receipt.status !== 'success') throw new Error(`transfer reverted ${hash}`);
  console.log('confirmed in block', receipt.blockNumber.toString());
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
