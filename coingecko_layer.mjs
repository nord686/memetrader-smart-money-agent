// CoinGecko data layer (official CoinGecko MCP server via keyless Pipeworx gateway).
// Used for global market context, trending search and per-token due diligence.
// Free/keyless; optional COINGECKO_MCP_URL override. Caches: coingecko_cache.json (15m context, 24h token lookups).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MCP_URL = process.env.COINGECKO_MCP_URL || 'https://gateway.pipeworx.io/coingecko/mcp';
const CACHE = 'coingecko_cache.json';
const CONTEXT_TTL_MS = 15 * 60 * 1000;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function parseMcp(text) {
  const lines = String(text || '').split('\n');
  for (const line of lines) {
    const s = line.trim();
    if (!s.startsWith('data:')) continue;
    try {
      const j = JSON.parse(s.slice(5).trim());
      if (j.error) throw new Error(j.error.message || 'MCP error');
      const r = j.result || {};
      if (r.structuredContent) return r.structuredContent;
      const txt = (r.content || []).find(c => c.type === 'text')?.text;
      if (txt) return JSON.parse(txt);
    } catch (e) { /* try next line */ }
  }
  const s = String(text || '').trim();
  if (s.startsWith('{')) return JSON.parse(s);
  throw new Error('no JSON-RPC result in MCP response');
}

async function callTool(name, args = {}) {
  const r = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`CoinGecko MCP HTTP ${r.status}`);
  return parseMcp(await r.text());
}

function loadCache() {
  if (existsSync(CACHE)) { try { return JSON.parse(readFileSync(CACHE, 'utf8')); } catch {} }
  return {};
}
function saveCache(c) { writeFileSync(CACHE, JSON.stringify(c, null, 2)); }

export async function fetchCoingeckoContext({ force = false } = {}) {
  const cache = loadCache();
  if (!force && cache.context?.fetchedAt && Date.now() - Date.parse(cache.context.fetchedAt) < CONTEXT_TTL_MS) return { ...cache.context, stale: false };
  try {
    const [mk, tr] = await Promise.all([
      callTool('get_market_data', { vs_currency: 'usd', order: 'market_cap_desc', limit: 25 }),
      callTool('coingecko_get_trending', {}),
    ]);
    const coins = (mk.coins || []).map(c => ({
      id: c.id, symbol: c.symbol, name: c.name, rank: c.rank, price: c.price,
      marketCap: c.market_cap, volume24h: c.volume_24h, change24h: c.change_24h_pct,
      high24h: c.high_24h, low24h: c.low_24h,
    }));
    const top10 = coins.filter(c => (c.rank || 999) <= 10 && !['usdt', 'usdc', 'usde', 'dai', 'busd'].includes(c.symbol));
    const avgCh24Top10 = top10.length ? top10.reduce((a, c) => a + (c.change24h || 0), 0) / top10.length : 0;
    const totalMcap = coins.reduce((a, c) => a + (c.marketCap || 0), 0);
    const totalVol = coins.reduce((a, c) => a + (c.volume24h || 0), 0);
    const trending = (tr.coins || []).map(c => ({ id: c.id, symbol: c.symbol, name: c.name, rank: c.market_cap_rank, score: c.score }));
    const ctx = {
      fetchedAt: new Date().toISOString(), source: 'CoinGecko API (MCP)',
      coins, trending, summary: {
        coinsCovered: coins.length, trackedMarketCapUsd: Math.round(totalMcap), trackedVolume24hUsd: Math.round(totalVol),
        top10AvgChange24h: +avgCh24Top10.toFixed(2),
        btc: coins.find(c => c.symbol === 'btc') || null, eth: coins.find(c => c.symbol === 'eth') || null, sol: coins.find(c => c.symbol === 'sol') || null,
      },
    };
    cache.context = ctx; saveCache(cache);
    return { ...ctx, stale: false };
  } catch (e) {
    if (cache.context) return { ...cache.context, stale: true, error: String(e.message || e) };
    return { fetchedAt: null, coins: [], trending: [], summary: {}, error: String(e.message || e), stale: true };
  }
}

export async function enrichTokenWithCoinGecko(symbol, { force = false } = {}) {
  const key = String(symbol || '').toLowerCase().trim();
  if (!key) return null;
  const cache = loadCache();
  cache.tokens = cache.tokens || {};
  const hit = cache.tokens[key];
  if (!force && hit && Date.now() - Date.parse(hit.fetchedAt) < TOKEN_TTL_MS) return { ...hit, stale: false };
  try {
    const s = await callTool('search_coins', { query: symbol });
    const list = s.coins || s.results || s || [];
    const arr = Array.isArray(list) ? list : [];
    const match = arr.find(c => String(c.symbol || '').toLowerCase() === key);
    if (!match?.id) return null;
    const d = await callTool('coingecko_get_coin', { id: match.id });
    const coin = d.coin || d;
    const rec = {
      fetchedAt: new Date().toISOString(), id: match.id, symbol: coin.symbol || match.symbol, name: coin.name || match.name,
      price: coin.price_usd ?? coin.price ?? null, marketCap: coin.market_cap_usd ?? coin.market_cap ?? null, rank: coin.market_cap_rank ?? null,
      volume24h: coin.volume_24h_usd ?? null,
      change24h: coin.change_24h_pct ?? coin.price_change_percentage_24h ?? null,
      change7d: coin.change_7d_pct ?? coin.price_change_percentage_7d ?? null,
      change30d: coin.change_30d_pct ?? coin.price_change_percentage_30d ?? null,
      ath: coin.ath_usd ?? coin.ath ?? null, athChangePct: coin.ath_change_pct ?? coin.ath_change_percentage ?? null,
      circulatingSupply: coin.circulating_supply ?? null, totalSupply: coin.total_supply ?? null,
      categories: Array.isArray(coin.categories) ? coin.categories.slice(0, 4) : [],
      description: typeof coin.description === 'string' ? coin.description.slice(0, 220) : null,
    };
    cache.tokens[key] = rec; saveCache(cache);
    return { ...rec, stale: false };
  } catch (e) {
    if (hit) return { ...hit, stale: true, error: String(e.message || e) };
    return null;
  }
}
