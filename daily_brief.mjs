// MemeTrader daily "Smart-Money Structure Brief" generator — own-content product MVP.
// Reads local scan/shadow artifacts and writes a clean Markdown + standalone HTML brief.
// No external calls, no secrets. Disclaimers included: research/education, not financial advice.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
const J = f => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
const ideas = J('market_ideas.json') || {};
const book = J('paper_ideas.json') || { active: [], closed: [] };
const paper = J('paper_state.json') || {};
const at = ideas.at || new Date().toISOString();
const date = at.slice(0, 10);
const pct = x => `${x > 0 ? '+' : ''}${Number(x || 0).toFixed(1)}%`;
const usd = x => '$' + Number(x || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const closed = book.closed || [];
const wins = closed.filter(c => (c.pnlPctNet ?? 0) > 0).length;
const avgNet = closed.length ? closed.reduce((a, c) => a + (c.pnlPctNet || 0), 0) / closed.length : 0;
// Risk-adjusted metrics: profit factor, payoff, expectancy, max drawdown (cumulative % points, closed shadow ideas)
function perfMetrics(list, val = c => c.pnlPctNet || 0) {
  const n = list.length;
  const vals = list.map(val);
  const w = vals.filter(v => v > 0), l = vals.filter(v => v <= 0);
  const sumW = w.reduce((a, b) => a + b, 0), sumL = l.reduce((a, b) => a + b, 0);
  const avgW = w.length ? sumW / w.length : 0, avgL = l.length ? sumL / l.length : 0;
  let cum = 0, peak = 0, dd = 0;
  for (const v of vals) { cum += v; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); }
  return { n, winrate: n ? (w.length / n) * 100 : 0, avg: n ? vals.reduce((a, b) => a + b, 0) / n : 0, avgW, avgL,
    profitFactor: sumL < 0 ? sumW / Math.abs(sumL) : (sumW > 0 ? Infinity : 0), payoff: avgL < 0 ? avgW / Math.abs(avgL) : (avgW > 0 ? Infinity : 0), maxDD: dd };
}
const sm = perfMetrics(closed);
const tradesRaw = existsSync('server_trades.json') ? (() => { try { return JSON.parse(readFileSync('server_trades.json', 'utf8')); } catch { return []; } })() : [];
const realizedTrades = (Array.isArray(tradesRaw) ? tradesRaw : []).filter(t => t.type === 'close' || t.type === 'tp1' || t.type === 'tp2' || Math.abs(t.pnlUsd || 0) > 0);
const pm = perfMetrics(realizedTrades, t => t.pnlUsd || 0);
const shadowOpenPnl = (book.active || []).reduce((a, p) => a + ((p.lastPrice || p.entry) / p.entry - 1) * 100, 0) / Math.max(1, (book.active || []).length);
const fmtN = x => x === Infinity ? '∞' : Number(x).toFixed(2);
const lines = [];
lines.push(`# MemeTrader — Smart-Money Structure Brief · ${date}`);
lines.push('');
lines.push(`_Generated ${at}. Research/education only — not financial advice. Paper/shadow evidence, no live signals._`);
lines.push('');
lines.push(`**Regime:** ${ideas.regime?.label || 'n/a'} (factor ×${ideas.regime?.factor ?? 1}) · **Universe:** ${ideas.universe ?? '?'} pools · **Structurally eligible:** ${ideas.eligible ?? '?'} · **Fee-aware edge threshold:** ${ideas.minExpectedPct ?? '?'}% round-trip cost ${ideas.costPct ?? '?'}%`);
const cg = ideas.coingecko || {};
const cs = cg.summary || {};
if (cs.btc || cs.trackedMarketCapUsd) {
  lines.push('');
  lines.push(`**CoinGecko API market context:** tracked mcap $${((cs.trackedMarketCapUsd || 0) / 1e9).toFixed(0)}B · 24h volume $${((cs.trackedVolume24hUsd || 0) / 1e9).toFixed(0)}B · top-10 avg 24h ${pct(cs.top10AvgChange24h)} · BTC $${cs.btc?.price ?? '-'} (${pct(cs.btc?.change24h)}) · ETH $${cs.eth?.price ?? '-'} (${pct(cs.eth?.change24h)}) · SOL $${cs.sol?.price ?? '-'} (${pct(cs.sol?.change24h)})`);
  if ((cg.trending || []).length) lines.push(`**CoinGecko trending search:** ${cg.trending.slice(0, 10).map(t => t.symbol).join(', ')}`);
}
lines.push('');
lines.push('## 1. What the structural layer looks at');
lines.push('- Holder cap-table: top-10 raw and pool-adjusted, insider transfer networks, holder count growth.');
lines.push('- Smart-money footprints: fresh (<7d) vs aged (≥30d) wallets in recent trades; funding source and clusters (shared funders); top-holder entrants/exits between scans; paid boosts flag.');
lines.push('- Liquidity & audit: LP locked %, locked USD, mint/freeze authorities, fees, holders, rug score.');
lines.push('- Entry rule: momentum/oversold trigger must clear ≥2× round-trip cost; exits set before entry.');
lines.push('');
lines.push('## 2. Top paper-tracked ideas');
const top = ideas.top || [];
if (!top.length) lines.push('_No setups cleared the fee-aware edge threshold at the last scan._');
for (const [i, x] of top.slice(0, 5).entries()) {
  const st = x.structure || {};
  lines.push(`### ${i + 1}. ${x.symbol} — ${x.type} (${x.origin || x.source || ''})`);
  lines.push(`- Entry \`${x.entry}\` · stop \`${x.stop}\` (−${100 - Math.round((x.stop / x.entry) * 100)}%) · TP1 \`${x.tp1}\` · TP2 \`${x.tp2}\``);
  lines.push(`- Expected ${pct(x.expectedPct)} gross → ${pct(x.netExpectedPct)} net · score ${x.score} · liquidity ${usd(x.liq)} · vol24 ${usd(x.vol24)} · age ${x.ageMin ?? '?'} min`);
  lines.push(`- Structure: top-10 non-pool ${st.top10NonPoolPct}% · insider networks ${st.insiderNetworksPct}% · holders ${st.totalHolders} · LP locked ${st.lpLockedPct}% · buy ratio h1 ${st.buyRatioH1} · multiplier ×${st.multiplier}`);
  if (st.smartMoneyScore !== undefined) lines.push(`- Wallets: smartMoney ${st.smartMoneyScore} · fresh buyers ${st.freshTopBuyers ?? '-'} · aged accumulators ${st.agedAccumulators ?? '-'} · trade USD buy ratio ${st.tradeFlow?.buyRatioUsd ?? '-'}`);
  if (st.holderDelta) lines.push(`- Holder delta (${st.holderDelta.minutesAgo}m): new top ${st.holderDelta.newTop}, exited ${st.holderDelta.exited}, increased ${st.holderDelta.increased}, decreased ${st.holderDelta.decreased}${st.holderDelta.holdersDelta != null ? `, holders ${st.holderDelta.holdersDelta >= 0 ? '+' : ''}${st.holderDelta.holdersDelta}` : ''}`);
  if (st.conyr) lines.push(`- Conyr: smart-money buyer signal ${((st.conyr.buyerQuality?.smartMoneySignal ?? 0) * 100).toFixed(1)}% · buyers ${st.conyr.buyerQuality?.totalBuyers ?? 0} · bundles ${st.conyr.bundles?.count ?? 0} (${st.conyr.bundles?.bundledSupplyPct ?? 0}% supply)${st.conyrMultiplier ? ` · multiplier ×${st.conyrMultiplier}` : ''}`);
  if (st.coingecko) lines.push(`- CoinGecko: ${st.coingecko.name} (\`${st.coingecko.id}\`, rank ${st.coingecko.rank ?? '-'}) · mcap ${usd(st.coingecko.marketCap)} · 24h ${pct(st.coingecko.change24h)} · 7d ${pct(st.coingecko.change7d)}`);
  if (st.boost) lines.push(`- ⚠ Paid boost active (${st.boost.active}) — visibility spend, treat with caution`);
  lines.push('');
}
lines.push('## 3. Clean-structure watchlist (no trigger yet)');
const watch = ideas.watch || [];
if (!watch.length) lines.push('_None._');
for (const w of watch.slice(0, 6)) {
  lines.push(`- **${w.symbol}** — top-10 non-pool ${w.top10NonPoolPct}% · insider nets ${w.insiderNetworksPct}% · holders ${w.holders} · liq ${usd(w.liq)} · 1h ${pct(w.ch?.h1)} / 24h ${pct(w.ch?.h24)} · buy ratio h1 ${w.buyRatioH1}`);
}
lines.push('');
lines.push('## 4. Shadow track record (paper)');
lines.push(`- Closed shadow ideas: ${closed.length} · win rate ${closed.length ? Math.round((wins / closed.length) * 100) : 0}% · avg net ${pct(avgNet)}`);
lines.push(`- Risk metrics (closed): profit factor ${fmtN(sm.profitFactor)} · payoff (avg win/avg loss) ${fmtN(sm.payoff)} · expectancy ${pct(sm.avg)} · avg win ${pct(sm.avgW)} / avg loss ${pct(sm.avgL)} · max DD ${pct(sm.maxDD)} pp`);
lines.push(`- Canonical paper realized: ${pm.n} close events · win rate ${Math.round(pm.winrate)}% · profit factor ${fmtN(pm.profitFactor)} · expectancy $${pm.avg.toFixed(2)} · max DD $${pm.maxDD.toFixed(2)}`);
lines.push(`- Open shadow mark-to-market: ${(book.active || []).length} ideas, avg ${pct(shadowOpenPnl)}`);
for (const c of closed.slice(-5)) lines.push(`  - ${c.symbol}: ${c.status || 'closed'} ${pct(c.exitPct)} price, net ${pct(c.pnlPctNet)}`);
lines.push(`- Active shadow ideas: ${(book.active || []).length}`);
for (const a of (book.active || []).slice(0, 8)) {
  const last = a.lastPrice || a.entry;
  lines.push(`  - ${a.symbol}: entry ${a.entry} → ${last} (${pct((last / a.entry - 1) * 100)})${a.tp1Hit ? ' · TP1 hit' : ''}`);
}
lines.push('');
lines.push('## 4b. KOL / smart-money convergence (SolSignal, 24h)');
const kw = ideas.kolWatch || [];
if (!kw.length) lines.push('_No KOL-convergence data (free tier limit or cache stale)._');
for (const k of kw) lines.push(`- **${k.symbol}** — ${k.kolsBuying} KOL buying / ${k.kolsSelling} selling, net ${k.netFlowSol >= 0 ? '+' : ''}${k.netFlowSol} SOL (${k.trades} trades) · liq ${usd(k.liq)} · mcap ${usd(k.mcap)} · ${k.signal}`);
lines.push('');
lines.push('## 5. Canonical paper portfolio (server core)');
if (paper.positions) {
  lines.push(`- Equity ${usd(paper.equity)} · tier ${paper.tier || 'legacy'} · reserve ${usd(paper.reserveUsd || 0)} · available ${usd(paper.availableEquity ?? paper.equity)} · open ${paper.positions.length}`);
  for (const p of paper.positions) lines.push(`  - ${p.symbol}: entry ${p.entry}, last ${p.lastPrice}, stop ${p.stop}, TP1 ${p.tp1}, remaining ${p.remainingPct}%`);
} else lines.push('_No data._');
lines.push('');
lines.push('## 6. Method & disclosures');
lines.push('- Data: CoinGecko API (market context, trending, token due diligence via CoinGecko MCP), Rugcheck (holders, insider networks, LP), DexScreener (pools, txns), GeckoTerminal (trending/top-volume pools, recent trades), Solana RPC/Helius (wallet first-tx age & funder), Conyr (bundle summary, buyer quality), SolSignal (KOL convergence), CoinPaprika (context).');
lines.push('- CoinGecko attribution: market data provided by CoinGecko API (https://www.coingecko.com/en/api).');
lines.push('- Fee-aware: Solana round-trip assumed 4% (2%/side) + fixed network cost per ticket; risk sizing scales with deposit tiers (micro/small/standard).');
lines.push('- Shadow ideas are paper-only; past structure does not guarantee future returns. Always verify a token yourself; never risk more than you can lose.');
lines.push('');
const md = lines.join('\n');
mkdirSync('briefs', { recursive: true });
writeFileSync(`briefs/${date}.md`, md);
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MemeTrader Structure Brief ${date}</title><style>body{font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:860px;margin:32px auto;padding:0 18px;color:#14181f;background:#fafbfc}h1{font-size:1.7rem;margin:.2em 0}h2{margin-top:1.6em;border-bottom:1px solid #e3e7ec;padding-bottom:.25em}h3{margin:1.1em 0 .3em}code{background:#eef1f5;padding:.1em .35em;border-radius:4px;font-size:.9em}ul{padding-left:1.25em}li{margin:.22em 0}.disc{color:#5b6472;font-size:.9rem}</style></head><body><pre style="white-space:pre-wrap;font:inherit">${md.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></body></html>`;
writeFileSync(`briefs/${date}.html`, html);
console.log(`daily_brief ${date}: ideas ${top.length}, watch ${watch.length}, shadow active ${(book.active || []).length}/closed ${closed.length} -> briefs/${date}.md + .html`);
console.log(md.slice(0, 900));
