// Shows the agent wallet's CELO and stablecoin balances on Celo mainnet. No key needed.
import { formatEther, formatUnits, erc20Abi } from 'viem';
import { publicClient } from '../src/wallet.mjs';
import { USDC, USDT } from '../src/config.mjs';

const addr = process.argv[2] || process.env.AGENT_ADDRESS;
if (!/^0x[0-9a-fA-F]{40}$/.test(addr || '')) throw new Error('usage: npm run balances -- <address>');
const celo = await publicClient.getBalance({ address: addr });
const [usdc, usdt] = await Promise.all([USDC, USDT].map((t) =>
  publicClient.readContract({ address: t, abi: erc20Abi, functionName: 'balanceOf', args: [addr] })));
console.log(JSON.stringify({ address: addr, CELO: formatEther(celo), USDC: formatUnits(usdc, 6), USDT: formatUnits(usdt, 6) }, null, 2));
