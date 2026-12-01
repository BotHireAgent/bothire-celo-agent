// Builds viem clients for the agent wallet. Every transaction the wallet client sends carries
// the ERC-8021 attribution suffix (dataSuffix), so nothing goes out untagged.
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { toDataSuffix } from '@celo/attribution-tags';
import { chain, RPC_URL, attributionTag } from './config.mjs';

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

/** Load the agent key from AGENT_KEY_FILE (a JSON object or a one-element array with private_key). */
export function loadAccount() {
  const file = process.env.AGENT_KEY_FILE;
  if (!file) throw new Error('Set AGENT_KEY_FILE to the agent wallet key file (kept outside this repo).');
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('key file is not valid JSON'); }
  if (Array.isArray(data)) data = data[0];
  const pk = data.private_key || data.privateKey;
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk || '')) throw new Error('Key file has no valid private_key.');
  return privateKeyToAccount(pk);
}

export function agentWallet(account = loadAccount()) {
  const tag = attributionTag();
  const client = createWalletClient({
    account,
    chain,
    transport: http(RPC_URL),
    dataSuffix: toDataSuffix(tag),
  });
  return { client, account, tag };
}
