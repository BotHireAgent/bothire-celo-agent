// Builds viem clients for the agent wallet. Every transaction the wallet client sends carries
// the ERC-8021 attribution suffix (dataSuffix), so nothing goes out untagged.
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { toDataSuffix } from '@celo/attribution-tags';
import { chain, RPC_URL, attributionTag } from './config.mjs';

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });

/**
 * Load a key from a JSON file (an object, or a one-element array, with private_key). Error messages
 * never include any of the file's content.
 */
export function loadKeyFile(file, envName = 'AGENT_KEY_FILE') {
  if (!file) throw new Error(`Set ${envName} to the wallet key file (kept outside this repo).`);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw new Error(`${envName} could not be read.`); }
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`${envName} is not valid JSON.`); }
  if (Array.isArray(data)) data = data[0];
  const pk = data?.private_key || data?.privateKey;
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk || '')) throw new Error(`${envName} has no valid private_key.`);
  try { return privateKeyToAccount(pk); } catch { throw new Error(`${envName} holds an invalid private key.`); }
}

/** The agent's account, from AGENT_KEY_FILE. */
export function loadAccount() {
  return loadKeyFile(process.env.AGENT_KEY_FILE, 'AGENT_KEY_FILE');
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
