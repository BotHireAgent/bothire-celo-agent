// Swaps CELO for USDC on Uniswap v3 (Celo mainnet) from the agent wallet, so the agent holds a
// stablecoin float. Both transactions (approve, swap) carry the attribution tag.
// usage: node scripts/swap-celo-usdc.mjs <celoAmount> [--send]
import { parseEther, formatUnits, erc20Abi } from 'viem';
import { agentWallet, publicClient } from '../src/wallet.mjs';
import { USDC } from '../src/config.mjs';

const ROUTER = '0x5615CDAb10dc425a742d643d949a7F474C01abc4'; // Uniswap SwapRouter02 on Celo
const QUOTER = '0x82825d0554fA07f7FC52Ab63c961F330fdEFa8E8'; // Uniswap QuoterV2 on Celo
const CELO_TOKEN = '0x471EcE3750Da237f93B8E339c536989b8978a438'; // native CELO's ERC-20 interface
const FEES = [100, 500, 3000, 10000];
const SLIPPAGE_BPS = 200n; // accept at most 2% below the quote

const quoterAbi = [{ type: 'function', name: 'quoteExactInputSingle', stateMutability: 'nonpayable', inputs: [{ type: 'tuple', components: [{ name: 'tokenIn', type: 'address' }, { name: 'tokenOut', type: 'address' }, { name: 'amountIn', type: 'uint256' }, { name: 'fee', type: 'uint24' }, { name: 'sqrtPriceLimitX96', type: 'uint160' }] }], outputs: [{ name: 'amountOut', type: 'uint256' }, { type: 'uint160' }, { type: 'uint32' }, { type: 'uint256' }] }];
const routerAbi = [{ type: 'function', name: 'exactInputSingle', stateMutability: 'payable', inputs: [{ type: 'tuple', components: [{ name: 'tokenIn', type: 'address' }, { name: 'tokenOut', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'recipient', type: 'address' }, { name: 'amountIn', type: 'uint256' }, { name: 'amountOutMinimum', type: 'uint256' }, { name: 'sqrtPriceLimitX96', type: 'uint160' }] }], outputs: [{ name: 'amountOut', type: 'uint256' }] }];

async function sendOrWarn(client, args, what) {
  try {
    return await client.writeContract(args);
  } catch (e) {
    throw new Error(`${what} failed (${e.shortMessage || e.message}); it may have been broadcast: check the wallet's latest transactions before re-running`);
  }
}

async function main() {
  const amountStr = process.argv[2] || '';
  if (!/^\d+(\.\d{1,18})?$/.test(amountStr)) throw new Error('usage: node scripts/swap-celo-usdc.mjs <celoAmount> [--send]');
  const amountIn = parseEther(amountStr);
  if (amountIn <= 0n) throw new Error('usage: node scripts/swap-celo-usdc.mjs <celoAmount> [--send]');
  const send = process.argv.includes('--send');
  const { client, account } = agentWallet();

  let best = { fee: 0, out: 0n };
  for (const fee of FEES) {
    try {
      const { result } = await publicClient.simulateContract({ address: QUOTER, abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [{ tokenIn: CELO_TOKEN, tokenOut: USDC, amountIn, fee, sqrtPriceLimitX96: 0n }] });
      if (result[0] > best.out) best = { fee, out: result[0] };
    } catch { /* no pool at this fee tier */ }
  }
  if (best.out === 0n) throw new Error('no CELO/USDC pool quote');
  const minOut = (best.out * (10000n - SLIPPAGE_BPS)) / 10000n;
  console.log(`quote: ${amountStr} CELO -> ${formatUnits(best.out, 6)} USDC (fee ${best.fee}), min ${formatUnits(minOut, 6)}`);
  if (!send) { console.log('dry run; pass --send to swap'); return; }

  const allowance = await publicClient.readContract({ address: CELO_TOKEN, abi: erc20Abi, functionName: 'allowance', args: [account.address, ROUTER] });
  if (allowance < amountIn) {
    const h = await sendOrWarn(client, { address: CELO_TOKEN, abi: erc20Abi, functionName: 'approve', args: [ROUTER, amountIn] }, 'approve');
    console.log('approve sent', h);
    const r = await publicClient.waitForTransactionReceipt({ hash: h });
    if (r.status !== 'success') throw new Error(`approve reverted ${h}`);
  }
  const hash = await sendOrWarn(client, { address: ROUTER, abi: routerAbi, functionName: 'exactInputSingle', args: [{ tokenIn: CELO_TOKEN, tokenOut: USDC, fee: best.fee, recipient: account.address, amountIn, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }] }, 'swap');
  console.log('swap sent', hash);
  let receipt;
  try {
    receipt = await publicClient.waitForTransactionReceipt({ hash });
  } catch (e) {
    throw new Error(`swap sent; do NOT re-run — check https://celoscan.io/tx/${hash} (${e.shortMessage || e.message})`);
  }
  if (receipt.status !== 'success') throw new Error(`swap reverted ${hash}`);
  // read at the swap's block: a load-balanced RPC can otherwise answer from an older block
  const bal = await publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address], blockNumber: receipt.blockNumber }).catch(() => null);
  console.log('swap confirmed', hash, 'USDC balance', bal === null ? '(read failed; check the explorer)' : formatUnits(bal, 6));
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
