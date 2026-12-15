// Load local 0600 env files (runtime/*.env) into process.env without echoing values.
// Env files (keys) are never committed — see .gitignore and .env.example.
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const DIR = process.env.ENV_DIR || 'runtime';
if (existsSync(DIR)) {
  for (const f of readdirSync(DIR)) {
    if (!f.endsWith('.env')) continue;
    const raw = readFileSync(`${DIR}/${f}`, 'utf8').trim();
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  }
}
if (process.env.HELIUS_API_KEY && !process.env.SOLANA_RPC_URL) {
  process.env.SOLANA_RPC_URL = `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`;
}
