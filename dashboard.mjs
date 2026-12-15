// Static dashboard generator — renders the agent's latest grounded scan + paper portfolio into one HTML page.
// Usage: node src/dashboard.mjs [dataDir=sample] [outFile=docs/dashboard.html]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const DIR = process.argv[2] || 'sample';
const OUT = process.argv[3] || 'docs/dashboard.html';
const J = f => existsSync(`${DIR}/${f}`) ? JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) : null;
const ideas = J('market_ideas.json') || {};
const paper = J('paper_state.json') || {};
const book = J('paper_ideas.json') || { active: [], closed: [] };
const cg = ideas.coingecko || {};
const cs = cg.summary || {};
const pct = x => `${Number(x || 0) > 0 ? '+' : ''}${Number(x || 0).toFixed(1)}%`;
const usd = x => '$' + Number(x || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
const top = (ideas.top || []).slice(0, 4);
const closed = book.closed || [];
const wins = closed.filter(c => (c.pnlPctNet ?? 0) > 0).length;
const ideaRow = x => {
  const st = x.structure || {};
  return `<div class="idea">
    <div class="idea-head"><span class="sym">${esc(x.symbol)}</span><span class="tag">${esc(x.type)}</span><span class="score">score ${x.score}</span></div>
    <div class="kv"><b>Entry</b> ${x.entry} · <b>Stop</b> ${x.stop} · <b>TP1</b> ${x.tp1} · <b>TP2</b> ${x.tp2}</div>
    <div class="kv">Expected ${pct(x.expectedPct)} gross → <b>${pct(x.netExpectedPct)} net</b> after ${x.costPct}% round-trip · liq ${usd(x.liq)} · vol24 ${usd(x.vol24)}</div>
    <div class="pills">
      <span class="pill">top-10 non-pool ${st.top10NonPoolPct}%</span>
      <span class="pill">insider nets ${st.insiderNetworksPct}%</span>
      <span class="pill">holders ${st.totalHolders}</span>
      <span class="pill">LP locked ${st.lpLockedPct}%</span>
      <span class="pill">buy ratio h1 ${st.buyRatioH1}</span>
      <span class="pill warn">Conyr smart-money ${((st.conyr?.buyerQuality?.smartMoneySignal ?? 0) * 100).toFixed(1)}%</span>
      <span class="pill warn">bundles ${st.conyr?.bundles?.count ?? 0} · ${st.conyr?.bundles?.bundledSupplyPct ?? 0}% supply</span>
      ${st.conyrMultiplier ? `<span class="pill bad">Conyr mult ×${st.conyrMultiplier}</span>` : ''}
      ${st.coingecko ? `<span class="pill">CoinGecko mcap ${usd(st.coingecko.marketCap)}</span>` : ''}
    </div>
    ${st.funding ? `<div class="kv muted">Funding graph: sharedFunders ${st.funding.sharedFunders?.length ?? 0} · fresh cluster ${st.funding.freshClusterCount ?? 0}</div>` : ''}
  </div>`;
};
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MemeTrader — Smart-Money Agent Dashboard</title>
<style>
:root{--bg:#0b1020;--card:#121a2e;--line:#22304d;--ink:#e8eefc;--mut:#93a4c4;--grn:#3ddc97;--red:#ff6b7a;--amb:#ffb454;--cy:#5cc8ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.wrap{max-width:1180px;margin:0 auto;padding:28px 26px 40px}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;border-bottom:1px solid var(--line);padding-bottom:18px}
h1{font-size:26px;margin:0 0 4px;letter-spacing:-.02em}.sub{color:var(--mut);font-size:13px}
.badge{background:#18243f;border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:12px;color:var(--cy);white-space:nowrap}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
.stat{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
.stat .l{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.05em}.stat .v{font-size:24px;font-weight:700;margin-top:4px}
.stat .s{color:var(--mut);font-size:12px;margin-top:2px}
h2{font-size:16px;margin:22px 0 10px;color:var(--cy);text-transform:uppercase;letter-spacing:.06em}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px}
.idea{border-bottom:1px solid var(--line);padding:12px 0}.idea:last-child{border-bottom:0}
.idea-head{display:flex;align-items:center;gap:10px;margin-bottom:4px}
.sym{font-size:18px;font-weight:700}.tag{font-size:11px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;color:var(--amb);text-transform:uppercase}
.score{margin-left:auto;font-size:12px;color:var(--mut)}
.kv{font-size:13px;color:#cfd9ef;margin:3px 0}.kv.muted,.muted{color:var(--mut)}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}
.pill{font-size:11.5px;background:#0f1830;border:1px solid var(--line);border-radius:999px;padding:3px 9px;color:#cfd9ef}
.pill.warn{border-color:#5b4a1f;color:var(--amb)}.pill.bad{border-color:#5c2630;color:var(--red)}
.two{display:grid;grid-template-columns:1.05fr .95fr;gap:14px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid var(--line)}th{color:var(--mut);font-weight:500;font-size:11.5px;text-transform:uppercase}
.g{color:var(--grn)}.r{color:var(--red)}.a{color:var(--amb)}
footer{margin-top:22px;border-top:1px solid var(--line);padding-top:12px;color:var(--mut);font-size:12px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.arch{display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:12.5px}.arch span{background:#0f1830;border:1px solid var(--line);padding:6px 10px;border-radius:8px}.arch i{color:var(--mut);font-style:normal}
</style></head><body><div class="wrap">
<header><div><h1>MemeTrader — Smart-Money Research &amp; Paper-Trading Agent</h1>
<div class="sub">Grounded Solana market intelligence · CoinGecko API market context · structural analysis · autonomous risk-managed paper trading · generated ${esc(ideas.at || '')}</div></div>
<div class="badge">Paper / dry-run · no live signals</div></header>
<div class="grid">
  <div class="stat"><div class="l">Regime</div><div class="v">${esc(ideas.regime?.label || 'n/a').split(' (')[0]}</div><div class="s">factor ×${ideas.regime?.factor ?? 1} · CoinGecko top-10 24h ${pct(cs.top10AvgChange24h)}</div></div>
  <div class="stat"><div class="l">Scan funnel</div><div class="v">${ideas.universe ?? '?'} → ${ideas.eligible ?? '?'} → ${top.length}</div><div class="s">pools → structurally eligible → fee-aware ideas</div></div>
  <div class="stat"><div class="l">CoinGecko tracked mcap</div><div class="v">${usd((cs.trackedMarketCapUsd || 0) / 1e9)}B </div><div class="s">24h vol ${usd((cs.trackedVolume24hUsd || 0) / 1e9)}B · BTC ${usd(cs.btc?.price)} (${pct(cs.btc?.change24h)})</div></div>
  <div class="stat"><div class="l">Paper equity</div><div class="v">${usd(paper.totalEquity ?? paper.equity)}</div><div class="s">tier ${esc(paper.tier || 'micro')} · realized $${(paper.realizedUsd || 0).toFixed(2)} · reserve $${(paper.reserveUsd || 0).toFixed(3)} · halted ${paper.halted ?? 'null'}</div></div>
</div>
<h2>Pipeline architecture</h2>
<div class="panel"><div class="arch"><span>CoinGecko API (market context · trending · token DD)</span><i>＋</i><span>RugCheck · DexScreener · GeckoTerminal · Helius RPC</span><i>＋</i><span>Conyr bundle/buyer quality · SolSignal KOL convergence</span><i>→</i><span>structural gate + fee-aware score + Conyr/KOL multipliers</span><i>→</i><span>shadow tracker + risk-tiered paper portfolio + daily brief</span></div></div>
<h2>Top fee-aware ideas (grounded signals)</h2>
<div class="panel">${top.length ? top.map(ideaRow).join('') : '<div class="muted">No setups cleared the fee-aware threshold at the last scan.</div>'}</div>
<div class="two" style="margin-top:14px">
<div><h2>Shadow track record (paper)</h2><div class="panel">
<div class="kv">Closed ${closed.length} · win rate ${closed.length ? Math.round((wins / closed.length) * 100) : 0}% · active ${(book.active || []).length}</div>
<table><tr><th>Idea</th><th>Status</th><th>Net</th></tr>
${closed.slice(-4).map(c => `<tr><td>${esc(c.symbol)}</td><td>${esc(c.status)}</td><td class="${(c.pnlPctNet ?? 0) >= 0 ? 'g' : 'r'}">${pct(c.pnlPctNet)}</td></tr>`).join('')}
${(book.active || []).slice(0, 5).map(a => { const p = ((a.lastPrice || a.entry) / a.entry - 1) * 100; return `<tr><td>${esc(a.symbol)}</td><td>${a.tp1Hit ? 'TP1 hit · trailing' : 'open'}</td><td class="${p >= 0 ? 'g' : 'r'}">${pct(p)}</td></tr>`; }).join('')}
</table></div></div>
<div><h2>Canonical paper portfolio</h2><div class="panel">
<table><tr><th>Position</th><th>Entry</th><th>Last</th><th>Stop</th><th>TP1</th></tr>
${(paper.positions || []).map(p => { const pnl = ((p.lastPrice || p.entry) / p.entry - 1) * 100; return `<tr><td><b>${esc(p.symbol)}</b></td><td>${p.entry}</td><td class="${pnl >= 0 ? 'g' : 'r'}">${p.lastPrice} (${pct(pnl)})</td><td>${p.stop}</td><td>${p.tp1}</td></tr>`; }).join('')}
</table>
<div class="kv muted" style="margin-top:8px">Risk tiers: micro (&lt;$25) 4% risk / −20% stop / +50%+100% TP / 15% trail / 1 pos / 20% profit reserve · small (&lt;$100) · standard (≥$100) 1% / −30% / −$3% day halt. Live execution exists but is dry-run by default.</div>
</div></div>
</div>
<h2>CoinGecko market context</h2><div class="panel"><div class="kv">Tracked mcap ${usd((cs.trackedMarketCapUsd||0)/1e9)}B · 24h vol ${usd((cs.trackedVolume24hUsd||0)/1e9)}B · top-10 avg 24h ${pct(cs.top10AvgChange24h)} · BTC ${usd(cs.btc?.price)} (${pct(cs.btc?.change24h)}) · ETH ${usd(cs.eth?.price)} (${pct(cs.eth?.change24h)}) · SOL ${usd(cs.sol?.price)} (${pct(cs.sol?.change24h)})</div>
<div class="kv muted">Trending search: ${(cg.trending || []).slice(0, 12).map(t => esc(t.symbol)).join(', ')}</div></div>
<footer><div>Data: CoinGecko API (via CoinGecko MCP) · RugCheck · DexScreener · GeckoTerminal · Helius RPC · Conyr · SolSignal · CoinPaprika. Market data provided by CoinGecko API.</div><div>Research/education only — not financial advice.</div></footer>
</div></body></html>`;
writeFileSync(OUT, html);
console.log(`dashboard -> ${OUT} (${html.length} bytes)`);
