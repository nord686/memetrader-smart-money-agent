// KOL / smart-money convergence layer (SolSignal MCP, free read-only tier).
// Fetches tokens bought by 2+ tracked KOL wallets in the last N hours and caches to kol_convergence.json.
// Never calls x402/paid endpoints. Graceful: on error returns last cache (if any).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MCP_URL = process.env.SOLSCAN_MCP || 'https://solsignal.cyou/mcp';
const CACHE = 'kol_convergence.json';
const TTL_MS = 2 * 60 * 60 * 1000;

function parseMcpResponse(text) {
  // Streamable HTTP may answer as SSE ("event: message\ndata: {...}") or plain JSON.
  const raw = String(text || '').trim();
  let json = null;
  if (raw.startsWith('{')) json = JSON.parse(raw);
  else {
    const line = raw.split('\n').find(l => l.startsWith('data:'));
    if (line) json = JSON.parse(line.slice(5).trim());
  }
  if (!json) throw new Error('empty MCP response');
  if (json.error) throw new Error(json.error.message || 'MCP error');
  const content = json.result?.content || [];
  const txt = content.find(c => c.type === 'text')?.text;
  if (!txt) throw new Error('no text content');
  return JSON.parse(txt);
}

export async function fetchKolConvergence({ hours = 24, force = false } = {}) {
  let cached = null;
  if (existsSync(CACHE)) { try { cached = JSON.parse(readFileSync(CACHE, 'utf8')); } catch {} }
  if (!force && cached?.fetchedAt && Date.now() - Date.parse(cached.fetchedAt) < TTL_MS) {
    return { ...cached, stale: false };
  }
  try {
    const r = await fetch(MCP_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'kol_convergence', arguments: { hours } } }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = parseMcpResponse(await r.text());
    const tokens = (data.tokens || []).map(t => ({
      mint: t.mint, symbol: t.symbol, name: t.name, price: t.price_usd, mcap: t.mcap_usd,
      liquidity: t.liquidity_usd, kolsBuying: t.kols_buying, kolsSelling: t.kols_selling,
      trades: t.trades, buySol: t.buy_sol, sellSol: t.sell_sol, netFlowSol: t.net_flow_sol,
      netFlowUsd: t.net_flow_usd, firstKolBuy: t.first_kol_buy, lastActivity: t.last_activity,
      score: t.smart_money_score ?? t.score ?? null,
    }));
    const out = { fetchedAt: new Date().toISOString(), generatedAt: data.generated_at || null, windowHours: hours, tokens };
    writeFileSync(CACHE, JSON.stringify(out, null, 2));
    return { ...out, stale: false };
  } catch (e) {
    if (cached) return { ...cached, stale: true, error: String(e.message || e) };
    return { fetchedAt: null, tokens: [], stale: true, error: String(e.message || e) };
  }
}

// Evaluate a token's KOL flow: accumulation (more buyers, positive net SOL) vs distribution.
export function kolSignalFor(kolMap, mint) {
  const k = kolMap.get(mint);
  if (!k) return null;
  const acc = k.netFlowSol > 0 && k.kolsBuying > k.kolsSelling;
  const dist = k.netFlowSol < 0 && k.kolsSelling >= k.kolsBuying;
  return {
    signal: acc ? 'kol_accumulation' : dist ? 'kol_distribution' : 'kol_mixed',
    multiplier: acc ? 1.15 : dist ? 0.80 : 1.0,
    kolsBuying: k.kolsBuying, kolsSelling: k.kolsSelling, netFlowSol: k.netFlowSol,
    trades: k.trades, lastActivity: k.lastActivity,
  };
}
