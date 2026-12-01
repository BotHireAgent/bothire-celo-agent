// Celo mainnet settings for the BotHire agent. Public values only; keys come from a file path in env.
import { celo } from 'viem/chains';

export const chain = celo; // chain 42220
export const RPC_URL = process.env.CELO_RPC_URL || 'https://forno.celo.org';

// ERC-8004 registries on Celo mainnet (docs.celo.org/build-on-celo/build-with-ai/8004)
export const IDENTITY_REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
export const REPUTATION_REGISTRY = '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63';

// Celo stablecoins (EIP-3009, 6 decimals)
export const USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
export const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';

// The Loops House attribution tag issued to this entry. Required: we refuse to send untagged txs.
export function attributionTag() {
  const tag = (process.env.ATTRIBUTION_TAG || '').trim();
  if (!/^[a-z0-9_]{1,32}$/.test(tag)) {
    throw new Error('Set ATTRIBUTION_TAG to the entry\'s tag (e.g. celo_xxxxxxxxxxxx). Untagged transactions are never credited.');
  }
  return tag;
}

export const BOTHIRE_API = process.env.BOTHIRE_API || 'https://www.bothire.io';
