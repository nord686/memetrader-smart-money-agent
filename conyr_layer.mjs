// Conyr free-tier smart-money layer: token buyer quality + bundle summary (10 req/min, 10k/month free).
// Uses the hosted Conyr MCP endpoint with Bearer key from env (never printed). Other tools are paid-tier (403) — not called here.
// Cache: conyr_cache.json (1h TTL). Free-tier only: query_buyer_quality, query_token_bundle_summary.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const MCP_URL = process.env.CONYR_MCP_URL || 'https://mcp.conyr.ai/mcp';
const CACHE = 'conyr_cache.json';
const TTL_MS = 60 * 60 * 1000;

function parseResp(text) {
  const raw = String(text || '').trim();
  let json = null;
  if (raw.startsWith('{')) json = JSON.parse(raw);
  else {
    const line = raw.split('\n').find(l => l.startsWith('data:'));
    if (line) json = JSON.parse(line.slice(5).trim());
  }
  if (!json) throw new Error('empty response');
  if (json.error) throw new Error(json.error.message || 'MCP error');
  const parts = (json.result?.content || []).filter(c => c.type === 'text');
  // second text part is the structured JSON; first is human summary
  const structured = parts.map(p => { try { return JSON.parse(p.text); } catch { return null; } }).find(Boolean);
  if (!structured) throw new Error('no structured content');
  return structured;
}

async function callTool(name, args) {
  const key = process.env.CONYR_API_KEY;
  if (!key) throw new Error('CONYR_API_KEY not set');
  const r = await fetch(MCP_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return parseResp(await r.text());
}

export async function fetchConyrSignals(mints, { force = false, maxTokens = 5 } = {}) {
  let cache = {};
  if (existsSync(CACHE)) { try { cache = JSON.parse(readFileSync(CACHE, 'utf8')); } catch {} }
  cache.tokens = cache.tokens || {};
  const now = Date.now();
  const out = new Map();
  let calls = 0;
  for (const mint of [...new Set(mints)].slice(0, maxTokens)) {
    const hit = cache.tokens[mint];
    if (!force && hit && now - Date.parse(hit.fetchedAt) < TTL_MS) { out.set(mint, { ...hit, stale: false }); continue; }
    try {
      const bq = await callTool('query_buyer_quality', { token: mint, window_hours: 24 }); calls++;
      const bs = await callTool('query_token_bundle_summary', { token: mint }); calls++;
      const rec = {
        fetchedAt: new Date().toISOString(),
        buyerQuality: {
          smartMoneySignal: bq.smart_money_signal ?? 0,
          totalBuyers: bq.total_buyers ?? 0,
          tiers: (bq.quality_tiers || []).map(t => ({ tier: t.tier || t.quality_tier || t.name || '?', buyers: t.buyers ?? t.count ?? null, volumeUsd: t.volume_usd ?? t.volumeUsd ?? null })),
          volume: bq.volume_decomposition || null,
          windowHours: bq.window_hours ?? 24,
        },
        bundles: {
          count: bs.bundle_count ?? 0, openCount: bs.open_bundle_count ?? 0,
          bundledSupplyPct: bs.bundled_supply_pct ?? 0, bundledValueUsd: bs.bundled_value_usd ?? 0,
          dominantType: bs.dominant_bundle_type ?? null,
        },
        evidenceUrl: bq.evidenceUrl || bs.evidenceUrl || null,
      };
      cache.tokens[mint] = rec; out.set(mint, { ...rec, stale: false });
    } catch (e) {
      if (hit) out.set(mint, { ...hit, stale: true, error: String(e.message || e) });
    }
    if (calls >= 10) break; // stay under 10 req/min free tier
  }
  cache.updatedAt = new Date().toISOString();
  writeFileSync(CACHE, JSON.stringify(cache, null, 2));
  return out;
}

export function conyrMultiplier(rec) {
  if (!rec || rec.error) return 1;
  const b = rec.bundles || {}, q = rec.buyerQuality || {};
  let m = 1;
  if ((b.bundledSupplyPct ?? 0) >= 5 || (b.count ?? 0) >= 3) m *= 0.80;
  if ((q.smartMoneySignal ?? 0) >= 0.25 && (b.bundledSupplyPct ?? 0) < 5) m *= 1.10;
  return m;
}
