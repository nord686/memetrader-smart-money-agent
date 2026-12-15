// MemeTrader market_scan v2 — whole-crypto fast-profit screener with structural/smart-money layer.
// Sources: server /market + /latest + /prices; GT top-volume pools (niche universe);
// structure_analyzer (rugcheck holders/insider networks/LP, DexScreener txns, GT recent trades,
// Solana RPC wallet ages). Rules: expected move >= 2x round-trip cost (4% -> min 8%),
// stop -30%, TP1 +50% (25%, stop->BE), TP2 +100% (25%), trail 18%; risk 1%/trade.
import './env_load.mjs';
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { analyzeUniverse, deepAnalyzeShortlist, flushCaches } from './structure_analyzer.mjs';
import { fetchKolConvergence, kolSignalFor } from './kol_layer.mjs';
import { fetchConyrSignals, conyrMultiplier } from './conyr_layer.mjs';
import { fetchCoingeckoContext, enrichTokenWithCoinGecko } from './coingecko_layer.mjs';

const BASE = process.env.MEME_BASE || 'https://meme-scan.nord686.workers.dev';
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const BASE_COST_PCT = Number(process.env.COST_PCT || 4);
const MIN_EDGE = 2;
const CFG = JSON.parse(readFileSync('config.json', 'utf8'));
const state = existsSync('paper_state.json') ? JSON.parse(readFileSync('paper_state.json', 'utf8')) : {};
const EQUITY = state.totalEquity || state.equity || 10;
const RESERVE = +state.reserveUsd || 0;
const AVAILABLE = Math.max(0, EQUITY - RESERVE);
// Deposit-scaled risk tiers (config.risk_tiers, mirrors worker.mjs CFG.tiers).
const r2 = x => Math.round(x * 100) / 100;
const TIERS = CFG.risk_tiers || {};
function tierFor(eq) {
  if (eq < (TIERS.micro?.upTo ?? 25)) return { name: 'micro', ...(TIERS.micro || {}) };
  if (eq < (TIERS.small?.upTo ?? 100)) return { name: 'small', ...(TIERS.small || {}) };
  return { name: 'standard', ...(TIERS.standard || {}) };
}
const TIER = tierFor(AVAILABLE);
const RISK = {
  ...CFG.risk,
  stop_loss_pct: TIER.stop_loss_pct ?? CFG.risk.stop_loss_pct,
  take_profit: TIER.take_profit ?? CFG.risk.take_profit,
  risk_per_trade_pct: TIER.risk_per_trade_pct ?? CFG.risk.risk_per_trade_pct,
  trailing_stop_pct: TIER.trailing_stop_pct ?? CFG.risk.trailing_stop_pct,
};
const NOTIONAL = r2(Math.min(AVAILABLE * 0.5, Math.max(TIER.min_notional_usd || 0, (AVAILABLE * RISK.risk_per_trade_pct / 100) / (RISK.stop_loss_pct / 100))));
const FIXED_FEE_PER_SIDE = +CFG.paper_costs?.fixed_fee_usd_per_side || 0.007;
const COST_PCT = r2(BASE_COST_PCT + (NOTIONAL > 0 ? (FIXED_FEE_PER_SIDE * 2 / NOTIONAL) * 100 : 0));
const MIN_EXPECTED_PCT = r2(Math.max(TIER.min_edge_pct || 0, COST_PCT * MIN_EDGE));

const get = async (p, ms = 20000) => {
  const r = await fetch(BASE + p, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`);
  return r.json();
};
const ts = () => new Date().toISOString();
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const pct = x => `${x > 0 ? '+' : ''}${Number(x).toFixed(1)}%`;
const MAJORS = ['SOL', 'BTC', 'ETH', 'USDC', 'USDT', 'BNB', 'XRP', 'DOGE'];
function baseSymbol(name) { return String(name || '').split('/')[0].trim(); }
function classify(name) {
  const s = baseSymbol(name).toUpperCase();
  if (MAJORS.includes(s)) return 'major';
  if (/SOL$/.test(s) || /STAKED|STAKE/.test(s)) return 'lst';
  return 'meme';
}

// --- 1) pull server radar ---
const [market, latest] = await Promise.all([get('/market'), get('/latest')]);
const l = latest.latest || {};
const passed = (l.candidates || []).filter(c => c.pass);
const gtByAddr = new Map((market.gtTrending || []).map(g => [g.baseAddr, g]));
// KOL / smart-money convergence (SolSignal MCP, cached 2h; free read-only tier)
const kol = await fetchKolConvergence({ hours: 24 });
const kolMap = new Map((kol.tokens || []).map(t => [t.mint, t]));

// risk regime from majors
const maj = Object.fromEntries((market.majors || []).map(m => [m.symbol, m]));
const btc = maj.BTC || {}, sol = maj.SOL || {};
let regime = 1.0, regimeLabel = 'neutral';
if ((btc.ch6h || 0) > 0 && (sol.ch6h || 0) > 0 && (btc.ch1h || 0) >= 0 && (sol.ch1h || 0) >= 0) { regime = 1.05; regimeLabel = 'risk-on (majors 1h/6h up)'; }
else if ((btc.ch1h || 0) < 0 && (sol.ch1h || 0) < 0) { regime = 0.85; regimeLabel = 'risk-off (majors 1h down)'; }
else if ((btc.ch24 || 0) < -3 && (sol.ch24 || 0) < -3) { regime = 0.9; regimeLabel = 'cautious (majors 24h weak)'; }
// CoinGecko market context (CoinGecko API via MCP; cached 15m) — cross-check regime
const cg = await fetchCoingeckoContext();
const cgTop10 = cg?.summary?.top10AvgChange24h ?? 0;
if (cgTop10 <= -3) { regime = Math.min(regime, 0.85); regimeLabel += ' + CG risk-off'; }
else if (cgTop10 >= 2 && regime < 1.05) { regime = 1.05; regimeLabel += ' + CG risk-on'; }
const regimeCg = cgTop10 <= -3 ? 'risk-off' : cgTop10 >= 2 ? 'risk-on' : 'neutral';

// --- 2) expanded universe: server pass + GT trending + GT top-volume pools ---
const raw = [], seen = new Set();
const addRaw = e => { if (e.address && !seen.has(e.address)) { seen.add(e.address); raw.push(e); } };
for (const c of passed) {
  const g = gtByAddr.get(c.address);
  addRaw({ address: c.address, symbol: c.symbol, source: c.source, origin: 'server_pass', assetClass: c.assetClass || 'meme', gtCh: g?.ch, gtVolH1: g?.vol?.h1 });
}
for (const g of (market.gtTrending || [])) {
  if (!g.baseAddr) continue;
  addRaw({ address: g.baseAddr, symbol: baseSymbol(g.name), source: 'geckoterminal_trending', origin: 'gt_trending', assetClass: classify(g.name), gtCh: g.ch, gtVolH1: g.vol?.h1 });
}
let gtTopRel = [];
try {
  const r = await fetch(GT + 'pools?page=1&sort=h24_volume_usd_desc', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (r.ok) {
    const j = await r.json();
    gtTopRel = (j.data || []).slice(0, 20).map(p => ({
      mint: (p.relationships?.base_token?.data?.id || '').replace(/^solana_/, ''),
      a: p.attributes || {},
    }));
  }
} catch {}
for (const { mint, a } of gtTopRel) {
  if (!mint) continue;
  addRaw({
    address: mint, symbol: baseSymbol(a.name), source: 'geckoterminal_top_volume', origin: 'gt_top_volume', assetClass: classify(a.name),
    gtCh: {
      m5: +(a.price_change_percentage?.m5 || 0), m15: +(a.price_change_percentage?.m15 || 0),
      h1: +(a.price_change_percentage?.h1 || 0), h6: +(a.price_change_percentage?.h6 || 0), h24: +(a.price_change_percentage?.h24 || 0),
    },
    gtVolH1: Math.round(+(a.volume_usd?.h1 || 0)),
  });
}

// --- 3) structural layer ---
const analyzed = await analyzeUniverse(raw, CFG, {});
const eligible = analyzed.filter(s => s.eligible);
const rejected = analyzed.filter(s => !s.eligible);
// aggregate rejection reasons
const rejCount = {};
for (const s of rejected) for (const r of s.ineligibleReasons) rejCount[r.replace(/[\d.]+/g, 'N')] = (rejCount[r.replace(/[\d.]+/g, 'N')] || 0) + 1;

// --- 4) expected-move scoring on eligible structures ---
function evalIdea(s, originMap) {
  const useGt = s.gtCh && s.gtCh.h1 !== undefined && (s.chSource !== 'dexscreener' || Math.abs(s.gtCh.h6) > 0);
  const ch = useGt ? {
    m5: +s.gtCh.m5 || 0, m15: +s.gtCh.m15 || 0, h1: +s.gtCh.h1 || 0, h6: +s.gtCh.h6 || 0, h24: +s.gtCh.h24 || 0,
  } : s.ch;
  const volH1 = useGt ? (+s.gtVolH1 || s.volH1) : s.volH1;
  if (!ch || !volH1) return null;
  let type = null, expected = 0;
  if (ch.h24 <= -15 && ch.h1 > 0 && ch.m15 >= 0) {
    type = 'oversold_bounce'; expected = clamp(0.15 * Math.abs(ch.h24) + 0.5 * ch.h1, 4, 12);
  } else if (ch.h1 >= 10 && ch.m15 >= 2) {
    type = 'volume_thrust'; expected = clamp(0.5 * Math.abs(ch.h1) + 0.2 * ch.m15, 5, 20);
  } else if (ch.h6 >= 10 && (ch.h1 > 0 || ch.m15 > 1) && ch.m5 > -2) {
    type = s.ageMin > 0 && s.ageMin <= 240 ? 'post_listing' : 'momentum_breakout';
    expected = clamp(0.40 * Math.abs(ch.h6) + 0.25 * Math.abs(ch.m15), 5, 20);
  }
  if (!type || expected < MIN_EXPECTED_PCT) return null;

  const q = (s.liq >= 100000 ? 1 : s.liq >= 50000 ? 0.95 : 0.85) * (s.ageMin < 60 ? 0.85 : 1);
  const baseNet = expected - COST_PCT;
  const ks = kolSignalFor(kolMap, s.address);
  const score = +((baseNet * q * regime * s.multiplier * (ks?.multiplier ?? 1)) / RISK.stop_loss_pct).toFixed(4);
  const entry = s.price;
  const notional = NOTIONAL;
  const meta = originMap.get(s.address) || {};
  return {
    kind: 'solana_dex', type, symbol: s.symbol || meta.symbol || '?', address: s.address,
    source: meta.source || 'unknown', origin: meta.origin || 'unknown', assetClass: meta.assetClass || 'meme',
    entry, stop: +(entry * (1 - RISK.stop_loss_pct / 100)).toFixed(10),
    tp1: +(entry * (1 + RISK.take_profit[0] / 100)).toFixed(10),
    tp2: +(entry * (1 + RISK.take_profit[1] / 100)).toFixed(10),
    expectedPct: r2(expected), costPct: COST_PCT, netExpectedPct: r2(baseNet), score,
    chSource: useGt ? 'gt' : 'dexscreener', ch: { m5: r2(ch.m5), m15: r2(ch.m15), h1: r2(ch.h1), h6: r2(ch.h6), h24: r2(ch.h24) },
    liq: Math.round(s.liq), vol24: Math.round(s.vol24), volH1: Math.round(volH1), ageMin: s.ageMin,
    riskUsd: r2(AVAILABLE * RISK.risk_per_trade_pct / 100), notional, tier: TIER.name,
    expectedNetUsd: r2(notional * baseNet / 100),
    structure: {
      rawTop10Pct: s.rawTop10Pct, top10NonPoolPct: s.top10NonPoolPct,
      insiderNetworksPct: s.insiderNetworksPct, insiderNetworksCount: s.insiderNetworksCount,
      graphInsidersDetected: s.graphInsidersDetected, lpLockedPct: s.lpLockedPct, lpLockedUsd: s.lpLockedUsd,
      totalHolders: s.totalHolders, buyRatioH1: s.buyRatioH1, buyRatioM5: s.buyRatioM5,
      volAccel: s.volAccel, avgTradeH1: s.avgTradeH1, liqTurnover: s.liqTurnover,
      washSuspect: s.washSuspect, flags: s.flags, multiplier: s.multiplier,
      holderDelta: s.holderDelta || null,
      boost: s.boost || null,
      kol: ks || null,
    },
  };
}
const originMap = new Map(raw.map(e => [e.address, e]));
let solIdeas = eligible.map(s => evalIdea(s, originMap)).filter(Boolean).sort((a, b) => b.score - a.score);

// --- CEX movers: context only (non-Solana-DEX) ---
const moverIdeas = [];
for (const m of [...(market.movers1h || []), ...(market.movers24h || [])]) {
  if (!m.price || m.vol24 < 10e6) continue;
  let type = null, expected = 0;
  if (m.ch1h >= 3 && m.ch6h >= 5) { type = 'alt_momentum'; expected = clamp(0.5 * m.ch1h + 0.2 * m.ch6h, 3, 12); }
  else if (m.ch24 >= 20 && m.ch1h > 0 && m.ch6h >= 8) { type = 'alt_trend'; expected = clamp(0.15 * m.ch24 + 0.3 * m.ch6h, 3, 12); }
  if (!type || expected < MIN_EXPECTED_PCT) continue;
  moverIdeas.push({ kind: 'cex_alt', type, symbol: m.symbol, entry: m.price, stop: +(m.price * 0.7).toFixed(6), tp1: +(m.price * 1.5).toFixed(6), tp2: +(m.price * 2).toFixed(6), expectedPct: r2(expected), netExpectedPct: r2(expected - COST_PCT), executable: false, ch: { h1: m.ch1h, h6: m.ch6h, h24: m.ch24 }, vol24: m.vol24 });
}
moverIdeas.sort((a, b) => b.netExpectedPct - a.netExpectedPct);

// --- 5) deep structural check on top shortlist (recent trades + wallet ages) ---
const prelim = solIdeas.slice(0, 5);
const deepItems = prelim.map(i => {
  const s = eligible.find(x => x.address === i.address);
  return { ...s, ...i, address: i.address, topHolders: s.topHolders, poolAddress: s.poolAddress };
});
// deepAnalyzeShortlist expects items with address/topHolders/poolAddress
await deepAnalyzeShortlist(deepItems, CFG, { topN: 5 });
for (const d of deepItems) {
  const target = solIdeas.find(i => i.address === d.address);
  if (!target || !d.deep) continue;
  target.deep = d.deep;
  target.deepMultiplier = d.deepMultiplier ?? 1;
  target.score = +(target.score * (d.deepMultiplier ?? 1)).toFixed(4);
  target.structure.smartMoneyScore = d.deep.smartMoneyScore;
  target.structure.freshTopBuyers = d.deep.freshTopBuyers;
  target.structure.agedAccumulators = d.deep.agedAccumulators;
  target.structure.freshTopHolders = d.deep.freshTopHolders;
  target.structure.tradeFlow = d.deep.trades ? {
    n: d.deep.trades.n, buyRatioUsd: d.deep.trades.buyRatioUsd, netBuyUsd: d.deep.trades.netBuyUsd,
    uniqueWallets: d.deep.trades.uniqueWallets, repeatBuyers: d.deep.trades.repeatBuyers, anomalous: d.deep.trades.anomalous,
  } : null;
  target.structure.wallets = (d.deep.wallets || []).map(w => ({ role: w.role, ageDays: w.ageDays, txSample: w.txSample, exact: w.exact, fresh: w.fresh, aged: w.aged, netUsd: w.netUsd, pct: w.pct, funder: w.funder || null, fundedSol: w.fundedSol || 0, funderAgeDays: w.funderAgeDays ?? null }));
  target.structure.funding = d.deep.funding || null;
  if (target.structure.funding?.freshClusterCount >= 2) target.structure.flags = [...new Set([...(target.structure.flags || []), 'fresh_funder_cluster'])];
}
// Conyr free-tier layer (buyer quality + bundle summary) on the deep shortlist
let conyrOn = false;
try {
  const conyrMap = await fetchConyrSignals(deepItems.map(d => d.address), { maxTokens: 5 });
  conyrOn = conyrMap.size > 0;
  for (const [mint, rec] of conyrMap) {
    const target = solIdeas.find(i => i.address === mint);
    if (!target) continue;
    const cm = conyrMultiplier(rec);
    target.structure.conyr = rec;
    if (cm !== 1) {
      target.score = +(target.score * cm).toFixed(4);
      target.structure.conyrMultiplier = cm;
      if (cm < 1) target.structure.flags = [...new Set([...(target.structure.flags || []), 'conyr_bundle_risk'])];
    }
  }
} catch (e) { console.log('conyr layer error:', String(e.message || e)); }
// CoinGecko token due-diligence on the deep shortlist (grounded macro/market data per symbol)
for (const d of deepItems) {
  const target = solIdeas.find(i => i.address === d.address);
  if (!target) continue;
  try {
    const cgt = await enrichTokenWithCoinGecko(target.symbol);
    if (cgt) target.structure.coingecko = cgt;
  } catch {}
}
solIdeas.sort((a, b) => b.score - a.score);

const rankKey = x => x.kind === 'solana_dex' ? x.score : (x.netExpectedPct / 30) * 0.7;
const allIdeas = [...solIdeas, ...moverIdeas].sort((a, b) => rankKey(b) - rankKey(a));
const top = allIdeas.slice(0, 5);
// structural watchlist: eligible but not yet showing a quantity/price trigger (e.g. waiting for stabilization)
const watch = eligible
  .filter(x => !solIdeas.some(i => i.address === x.address))
  .filter(s => s.liq >= 50000 && (s.totalHolders || 0) >= 1000 && (s.rawTop10Pct ?? 100) <= 35 && (s.top10NonPoolPct ?? 100) <= 25 && s.insiderNetworksPct <= 12)
  .sort((a, b) => (b.totalHolders || 0) - (a.totalHolders || 0)).slice(0, 5)
  .map(s => ({ symbol: s.symbol, address: s.address, price: s.price, liq: Math.round(s.liq), vol24: Math.round(s.vol24), ageMin: s.ageMin, holders: s.totalHolders, rawTop10Pct: s.rawTop10Pct, top10NonPoolPct: s.top10NonPoolPct, insiderNetworksPct: s.insiderNetworksPct, graphInsidersDetected: s.graphInsidersDetected, lpLockedPct: s.lpLockedPct, buyRatioH1: s.buyRatioH1, ch: s.ch, multiplier: s.multiplier }));
flushCaches();

// --- 6) shadow paper tracker ---
let book = { updatedAt: null, active: [], closed: [] };
if (existsSync('paper_ideas.json')) { try { book = JSON.parse(readFileSync('paper_ideas.json', 'utf8')); } catch {} }
book.active = book.active || []; book.closed = book.closed || [];
async function refreshActive() {
  if (!book.active.length) return;
  let pm = {};
  try {
    const r = await fetch((process.env.RENDER_BASE || 'https://profit-engine-d4ol.onrender.com') + '/prices?addrs=' + book.active.map(a => a.address).join(','), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (r.ok) pm = await r.json();
  } catch {}
  for (const idea of book.active) {
    const q = pm[idea.address];
    const price = q && +q.price > 0 ? +q.price : idea.lastPrice;
    if (!price) continue;
    // Sanity: reject bogus feed quotes (e.g. a non-USD quote pool reported as priceUsd) — >20x or <0.05x entry.
    if (price / idea.entry > 20 || price / idea.entry < 0.05) {
      idea.badPriceFeed = idea.badPriceFeed || { at: ts(), price };
      continue;
    }
    delete idea.badPriceFeed;
    idea.lastPrice = price; idea.high = Math.max(idea.high || idea.entry, price); idea.updatedAt = ts();
    const effStop = idea.tp1Hit ? Math.max(idea.entry, idea.high * (1 - RISK.trailing_stop_pct / 100)) : idea.stop;
    if (price <= effStop) {
      idea.status = idea.tp1Hit ? 'trailing_stop' : 'stopped'; idea.exitPrice = price;
      idea.exitPct = r2((price / idea.entry - 1) * 100); idea.closedAt = ts(); idea.pnlPctNet = r2(idea.exitPct - COST_PCT);
    } else if (!idea.tp1Hit && price >= idea.tp1) {
      idea.tp1Hit = true; idea.tp1At = ts();
      appendFileSync('idea_journal.jsonl', JSON.stringify({ t: ts(), event: 'tp1_hit', symbol: idea.symbol, address: idea.address, price, entry: idea.entry }) + '\n');
    } else if (idea.tp1Hit && price >= idea.tp2 && !idea.tp2Hit) {
      idea.tp2Hit = true; idea.tp2At = ts();
      appendFileSync('idea_journal.jsonl', JSON.stringify({ t: ts(), event: 'tp2_hit', symbol: idea.symbol, address: idea.address, price, entry: idea.entry }) + '\n');
    }
  }
  const still = [], done = [];
  for (const idea of book.active) (idea.status ? done : still).push(idea);
  book.active = still;
  for (const c of done) {
    book.closed.push(c);
    appendFileSync('idea_journal.jsonl', JSON.stringify({ t: ts(), event: 'idea_close', symbol: c.symbol, address: c.address, entry: c.entry, exitPrice: c.exitPrice, exitPct: c.exitPct, netPct: c.pnlPctNet, status: c.status, type: c.type, structure: c.structure }) + '\n');
  }
}
await refreshActive();

const cooldownMs = 60 * 60 * 1000;
const known = new Set([...book.active.map(a => a.address), ...book.closed.filter(c => c.closedAt && Date.now() - Date.parse(c.closedAt) < cooldownMs).map(c => c.address)]);
for (const idea of top) {
  if (idea.kind !== 'solana_dex' || known.has(idea.address)) continue;
  const pos = {
    id: `${idea.address}-${Date.now()}`, address: idea.address, symbol: idea.symbol, type: idea.type,
    source: idea.source, origin: idea.origin, entry: idea.entry, stop: idea.stop, tp1: idea.tp1, tp2: idea.tp2,
    high: idea.entry, lastPrice: idea.entry, openedAt: ts(), tp1Hit: false, tp2Hit: false,
    expectedPct: idea.expectedPct, netExpectedPct: idea.netExpectedPct, score: idea.score, tier: idea.tier, notional: idea.notional,
    structure: idea.structure, status: null,
  };
  const held = (state.positions || []).some(p => p.address === idea.address);
  if (held) pos.note = 'also held in canonical paper';
  book.active.push(pos); known.add(idea.address);
  appendFileSync('idea_journal.jsonl', JSON.stringify({ t: ts(), event: 'idea_open', ...pos }) + '\n');
}
book.updatedAt = ts();
writeFileSync('paper_ideas.json', JSON.stringify(book, null, 2));

// --- 7) report ---
console.log(`market_scan v2 ${ts()} | regime: ${regimeLabel} (x${regime}) | BTC ${pct(btc.ch1h || 0)} 1h/${pct(btc.ch6h || 0)} 6h/${pct(btc.ch24 || 0)} 24h | SOL ${pct(sol.ch1h || 0)} 1h/${pct(sol.ch6h || 0)} 6h/${pct(sol.ch24 || 0)} 24h`);
console.log(`universe ${raw.length} (pass ${passed.length}/${l.total}, gtTrending ${(market.gtTrending || []).length}, topVol ${gtTopRel.length}, gtError ${market.gtError || 'none'}) | eligible ${eligible.length} | rejected ${rejected.length} | ideas ${solIdeas.length} | movers ${moverIdeas.length} | tier ${TIER.name} avail $${r2(AVAILABLE)} | cost ${COST_PCT}% rt, min expected ${MIN_EXPECTED_PCT}%`);
console.log('reject reasons:', Object.entries(rejCount).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join(', ') || 'none');
console.log(`\nTOP 5 IDEAS (entry/stop/tp1/tp2; tier ${TIER.name}, notional $${NOTIONAL}, risk $${r2(AVAILABLE * RISK.risk_per_trade_pct / 100)}, stop -${RISK.stop_loss_pct}%):`);
if (!top.length) console.log('  (none meet expected >= 2x cost right now)');
for (const [i, x] of top.entries()) {
  console.log(`  ${i + 1}. ${x.symbol} [${x.type}] ${x.origin || 'cex'} | entry ${x.entry} stop ${x.stop} tp1 ${x.tp1} tp2 ${x.tp2} | exp ${pct(x.expectedPct)} - ${x.costPct}% = net ${pct(x.netExpectedPct)} | score ${x.score} | liq $${x.liq ?? '-'} vol24 $${x.vol24 ?? '-'} age ${x.ageMin ?? '-'}m`);
  if (x.structure) {
    const st = x.structure;
    console.log(`     structure: rawTop10 ${st.rawTop10Pct}% npTop10 ${st.top10NonPoolPct}% insNets ${st.insiderNetworksPct}% (${st.insiderNetworksCount} nets, graph ${st.graphInsidersDetected}) | holders ${st.totalHolders} | LP ${st.lpLockedPct} | buyH1 ${st.buyRatioH1} m5 ${st.buyRatioM5} accel ${st.volAccel} avgTrade $${st.avgTradeH1} wash ${st.washSuspect} | mult ${st.multiplier}${st.smartMoneyScore !== undefined ? ` | smartMoney ${st.smartMoneyScore} freshBuyers ${st.freshTopBuyers} agedAccum ${st.agedAccumulators} tradeBuyUsd ${st.tradeFlow?.buyRatioUsd ?? '-'}` : ''} | flags [${st.flags.join(', ') || 'none'}]`);
  if (st.holderDelta) console.log(`     holderDelta (${st.holderDelta.minutesAgo}m): newTop ${st.holderDelta.newTop} (+${st.holderDelta.newTopPctSum}%) exited ${st.holderDelta.exited} increased ${st.holderDelta.increased} decreased ${st.holderDelta.decreased}${st.holderDelta.holdersDelta != null ? ` | holders ${st.holderDelta.holdersPrev}->${st.holderDelta.holdersNow} (${st.holderDelta.holdersDelta >= 0 ? '+' : ''}${st.holderDelta.holdersDelta}, ${st.holderDelta.holdersPerHour ?? '?'}/h)` : ''}`);
  if (st.boost) console.log(`     paid_boost: active ${st.boost.active}, total ${st.boost.total} (visibility spend - caution)`);
  if (st.conyr) console.log(`     conyr: smartMoney ${((st.conyr.buyerQuality?.smartMoneySignal ?? 0) * 100).toFixed(1)}% buyers ${st.conyr.buyerQuality?.totalBuyers ?? 0} | bundles ${st.conyr.bundles?.count ?? 0} supply ${st.conyr.bundles?.bundledSupplyPct ?? 0}% type ${st.conyr.bundles?.dominantType ?? '-'}${st.conyrMultiplier ? ` | mult x${st.conyrMultiplier}` : ''}${st.conyr.stale ? ' (stale)' : ''}`);
  if (st.coingecko) console.log(`     coingecko: ${st.coingecko.id} mcap $${Math.round(st.coingecko.marketCap || 0)} rank ${st.coingecko.rank ?? '-'} | 24h ${st.coingecko.change24h ?? '-'}% 7d ${st.coingecko.change7d ?? '-'}% | ${st.coingecko.name}`);
  if (st.funding) console.log(`     funding: sharedFunders ${st.funding.sharedFunders.length} ${st.funding.sharedFunders.map(f => `[${f.funder.slice(0, 6)}… ${f.wallets}w/${f.freshCount} fresh, age ${f.funderAgeDays}d]`).join(' ') || ''} freshCluster ${st.funding.freshClusterCount} unmatched ${st.funding.unmatched}`);
  for (const w of (st.wallets || [])) if (w.funder) console.log(`       wallet ${w.role} age ${w.ageDays}d ${w.fresh ? 'FRESH' : w.aged ? 'AGED' : ''} funded ${w.fundedSol} SOL by ${w.funder.slice(0, 6)}… (age ${w.funderAgeDays}d)`);
  }
}
if (watch.length) {
  console.log('\nSTRUCTURAL WATCHLIST (clean structure, no trigger yet):');
  for (const w of watch) console.log(`  ${w.symbol} liq $${w.liq} vol24 $${w.vol24} holders ${w.holders} | rawTop10 ${w.rawTop10Pct}% npTop10 ${w.top10NonPoolPct}% insNets ${w.insiderNetworksPct}% | buyH1 ${w.buyRatioH1} ch h1 ${pct(w.ch.h1)} h6 ${pct(w.ch.h6)} h24 ${pct(w.ch.h24)} | mult ${w.multiplier}`);
}
console.log(`\nshadow paper ideas: active ${book.active.length}, closed ${book.closed.length}`);
for (const p of book.active) console.log(`  ACTIVE ${p.symbol} entry ${p.entry} last ${p.lastPrice} (${pct((p.lastPrice / p.entry - 1) * 100)}) stop ${p.stop} tp1 ${p.tp1}${p.tp1Hit ? ' TP1-HIT' : ''}${p.note ? ' [' + p.note + ']' : ''}`);
for (const p of book.closed.slice(-5)) console.log(`  CLOSED ${p.symbol} ${p.status} entry ${p.entry} exit ${p.exitPrice} (${pct(p.exitPct)}), net ${pct(p.pnlPctNet || 0)}`);
console.log('\nContext movers 1h:', (market.movers1h || []).slice(0, 5).map(m => `${m.symbol} ${pct(m.ch1h)}`).join(', '));
console.log('Context movers 24h:', (market.movers24h || []).slice(0, 5).map(m => `${m.symbol} ${pct(m.ch24)}`).join(', '));
const kolWatch = (kol.tokens || []).filter(t => (t.liquidity || 0) >= 50000).slice(0, 5).map(t => ({
  symbol: t.symbol, mint: t.mint, price: t.price, mcap: Math.round(t.mcap || 0), liq: Math.round(t.liquidity || 0),
  kolsBuying: t.kolsBuying, kolsSelling: t.kolsSelling, netFlowSol: t.netFlowSol, trades: t.trades,
  signal: t.netFlowSol > 0 && t.kolsBuying > t.kolsSelling ? 'kol_accumulation' : t.netFlowSol < 0 ? 'kol_distribution' : 'kol_mixed',
  lastActivity: t.lastActivity,
}));
console.log(`\nKOL-convergence layer (SolSignal, ${kol.fetchedAt || 'n/a'}${kol.stale ? ', STALE' : ''}, ${(kol.tokens || []).length} tokens, <=${kol.windowHours || 24}h):`);
for (const k of (kol.tokens || []).slice(0, 5)) console.log(`  ${k.symbol} ${k.mint.slice(0, 8)}… liq $${Math.round(k.liquidity || 0)} mcap $${Math.round(k.mcap || 0)} | ${k.kolsBuying}B/${k.kolsSelling}S net ${k.netFlowSol >= 0 ? '+' : ''}${k.netFlowSol} SOL (${k.trades} trades) -> ${k.netFlowSol > 0 && k.kolsBuying > k.kolsSelling ? 'accumulation (+15%)' : k.netFlowSol < 0 ? 'distribution (-20%)' : 'mixed'}`);

console.log(`\nCoinGecko context (${cg.fetchedAt || 'n/a'}${cg.stale ? ', STALE' : ''}): tracked mcap $${((cg.summary?.trackedMarketCapUsd || 0) / 1e9).toFixed(0)}B vol24 $${((cg.summary?.trackedVolume24hUsd || 0) / 1e9).toFixed(0)}B | top-10 avg 24h ${cgTop10}% (${regimeCg}) | BTC $${cg.summary?.btc?.price ?? '-'} (${cg.summary?.btc?.change24h ?? '-'}%) SOL $${cg.summary?.sol?.price ?? '-'} (${cg.summary?.sol?.change24h ?? '-'}%) | trending: ${(cg.trending || []).slice(0, 8).map(t => t.symbol).join(', ')}`);
writeFileSync('market_ideas.json', JSON.stringify({ at: ts(), regime: { label: regimeLabel, factor: regime, coingeckoTop10Avg24h: cgTop10, coingeckoRegime: regimeCg }, costPct: COST_PCT, minExpectedPct: MIN_EXPECTED_PCT, universe: raw.length, eligible: eligible.length, rejected: rejected.length, rejectReasons: rejCount, top, watch, kolWatch, kol: { fetchedAt: kol.fetchedAt, stale: !!kol.stale, tokens: (kol.tokens || []).length }, coingecko: { fetchedAt: cg.fetchedAt, stale: !!cg.stale, summary: cg.summary, trending: (cg.trending || []).slice(0, 10) }, solIdeas, moverIdeas }, null, 2));
