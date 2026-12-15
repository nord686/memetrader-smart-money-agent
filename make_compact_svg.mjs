import { readFileSync, writeFileSync } from 'node:fs';
const S = 'sample/';
const J = f => JSON.parse(readFileSync(S + f, 'utf8'));
const ideas = J('market_ideas.json'), paper = J('paper_state.json'), book = J('paper_ideas.json');
const cs = (ideas.coingecko || {}).summary || {}, top = (ideas.top || []).slice(0, 4), closed = book.closed || [], act = book.active || [];
const pct = v => (Number(v || 0) > 0 ? '+' : '') + Number(v || 0).toFixed(1) + '%';
const usd = v => '$' + Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const E = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rect = (x, y, w, h, f, s) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="12" fill="' + f + '"' + (s ? ' stroke="' + s + '"' : '') + '/>';
const t = (x, y, s, sz, f, w, a) => '<text x="' + x + '" y="' + y + '" font-size="' + (sz || 13) + '" fill="' + (f || '#e8eefc') + '" font-weight="' + (w || 'normal') + '" text-anchor="' + (a || 'start') + '">' + E(s) + '</text>';
const BG = '#0b1020', CARD = '#121a2e', LINE = '#22304d', INK = '#e8eefc', MUT = '#93a4c4', GRN = '#3ddc97', RED = '#ff6b7a', AMB = '#ffb454', CY = '#5cc8ff';
const svg = body => '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"><rect width="1200" height="675" fill="' + BG + '"/><g font-family="ui-monospace,Menlo,Consolas,monospace">' + body.join('') + '</g></svg>';
{
  const b = [];
  b.push(t(36, 44, 'MemeTrader — Smart-Money Research & Paper-Trading Agent', 22, INK, 'bold'));
  b.push(t(36, 68, 'Grounded Solana intelligence · CoinGecko API market context · structural gate · risk-managed paper trading', 12, MUT));
  const regime = String(ideas.regime && ideas.regime.label || 'n/a').split(' (')[0];
  const stats = [['REGIME', regime, AMB], ['SCAN FUNNEL', ideas.universe + ' → ' + ideas.eligible + ' → ' + top.length, CY], ['COINGECKO MCAP', '$' + ((cs.trackedMarketCapUsd || 0) / 1e9).toFixed(0) + 'B', INK], ['PAPER EQUITY', usd(paper.totalEquity), GRN]];
  stats.forEach((s, i) => { const x = 36 + i * 288; b.push(rect(x, 90, 274, 86, CARD, LINE)); b.push(t(x + 14, 114, s[0], 10, MUT)); b.push(t(x + 14, 148, s[1], 24, s[2], 'bold')); });
  b.push(t(50, 208, 'CoinGecko: 24h vol ' + usd((cs.trackedVolume24hUsd || 0) / 1e9) + 'B · top-10 avg ' + pct(cs.top10AvgChange24h) + ' · BTC $' + (cs.btc && cs.btc.price) + ' (' + pct(cs.btc && cs.btc.change24h) + ') · SOL $' + (cs.sol && cs.sol.price) + ' (' + pct(cs.sol && cs.sol.change24h) + ') · trending ' + ((ideas.coingecko && ideas.coingecko.trending) || []).slice(0, 8).map(x => x.symbol).join(', '), 12, INK));
  b.push(rect(36, 226, 1128, 250, CARD, LINE));
  b.push(t(52, 252, 'TOP FEE-AWARE IDEAS (paper/shadow, no live execution)', 12, CY, 'bold'));
  let y = 282;
  for (const x of top) {
    const st = x.structure || {};
    b.push(t(52, y, x.symbol + '  [' + x.type + ']  score ' + x.score, 15, INK, 'bold'));
    b.push(t(620, y, 'entry ' + x.entry + ' · stop ' + x.stop + ' · tp1 ' + x.tp1, 11, MUT));
    y += 20;
    b.push(t(52, y, 'net ' + pct(x.netExpectedPct) + ' after ' + x.costPct + '% cost · liq ' + usd(x.liq) + ' · holders ' + st.totalHolders + ' · insNets ' + st.insiderNetworksPct + '% · npTop10 ' + st.top10NonPoolPct + '% · LP ' + st.lpLockedPct + '% · Conyr bundles ' + ((st.conyr && st.conyr.bundles && st.conyr.bundles.count) || 0) + ' (' + (((st.conyr && st.conyr.bundles && st.conyr.bundles.bundledSupplyPct) || 0).toFixed(1)) + '% supply)' + (st.conyrMultiplier ? ' ×' + st.conyrMultiplier : ''), 10.5, AMB));
    y += 32;
  }
  b.push(rect(36, 492, 1128, 128, CARD, LINE));
  b.push(t(52, 518, 'PAPER PORTFOLIO & SHADOW TRACK RECORD', 12, CY, 'bold'));
  b.push(t(52, 544, 'Canonical paper: ' + paper.positions.map(p => p.symbol + ' ' + pct(((p.lastPrice || p.entry) / p.entry - 1) * 100)).join(' · ') + ' · realized $' + (paper.realizedUsd || 0).toFixed(2) + ' · reserve $' + (paper.reserveUsd || 0).toFixed(3) + ' · halted ' + (paper.halted == null ? 'null' : paper.halted), 12, INK));
  b.push(t(52, 568, 'Shadow closed: ' + closed.slice(-3).map(c => c.symbol + ' ' + pct(c.pnlPctNet)).join(' · '), 12, INK));
  b.push(t(52, 592, 'Open shadow: ' + act.slice(0, 7).map(a => a.symbol + ' ' + pct(((a.lastPrice || a.entry) / a.entry - 1) * 100)).join(' · '), 11, MUT));
  b.push(t(36, 650, 'Data: CoinGecko API (market data provided by CoinGecko) · RugCheck · DexScreener · GeckoTerminal · Helius RPC · Conyr · SolSignal · CoinPaprika  |  Research/education only — not financial advice', 9.5, MUT));
  writeFileSync('docs/screenshots/01_overview.svg', svg(b));
}
{
  const b = [];
  b.push(t(36, 44, 'Paper evidence & grounded decision trail', 22, INK, 'bold'));
  b.push(t(36, 68, 'Every idea carries its structure, bundle and funding signals — reproducible from the JSON in sample/', 12, MUT));
  b.push(rect(36, 90, 1128, 44, CARD, LINE));
  b.push(t(52, 117, '2026-12-15 UTC · 35 pools → 10 structurally eligible → 4 fee-aware ideas · tier micro · dry-run', 12, CY, 'bold'));
  b.push(rect(36, 150, 552, 390, CARD, LINE));
  b.push(t(52, 176, 'SHADOW IDEAS (PAPER)', 12, CY, 'bold'));
  let y = 206;
  const rows = [...closed.slice(-3).map(c => [c.symbol, c.status || 'closed', c.pnlPctNet || 0]), ...act.slice(0, 6).map(a => [a.symbol, a.tp1Hit ? 'TP1 hit · trailing' : 'open', ((a.lastPrice || a.entry) / a.entry - 1) * 100])];
  for (const r of rows) { b.push(t(52, y, r[0], 13, INK, 'bold')); b.push(t(160, y, r[1], 11, MUT)); b.push(t(568, y, pct(r[2]), 13, r[2] >= 0 ? GRN : RED, 'bold', 'end')); y += 30; }
  b.push(rect(606, 150, 558, 390, CARD, LINE));
  b.push(t(622, 176, 'CANONICAL PAPER PORTFOLIO', 12, CY, 'bold'));
  y = 210;
  for (const p of paper.positions) {
    const pnl = ((p.lastPrice || p.entry) / p.entry - 1) * 100;
    b.push(t(622, y, p.symbol, 14, INK, 'bold')); b.push(t(1148, y, pct(pnl), 13, pnl >= 0 ? GRN : RED, 'bold', 'end')); y += 22;
    b.push(t(622, y, 'entry ' + p.entry + ' · last ' + p.lastPrice + ' · stop ' + p.stop, 10.5, MUT)); y += 16;
    b.push(t(622, y, 'tp1 ' + p.tp1 + ' · tp2 ' + p.tp2 + ' · remaining ' + p.remainingPct + '%', 10.5, MUT)); y += 36;
  }
  b.push(t(622, 400, 'Risk tiers scale with deposit:', 11, INK));
  b.push(t(622, 420, 'micro (<$25): 4% risk · −20% stop · TP +50%/+100% · trail 15%', 10, MUT));
  b.push(t(622, 438, 'small (<$100): 3% · −25% · 2 positions · standard: 1% · −30%', 10, MUT));
  b.push(t(622, 462, 'Fee-aware entry: expected ≥ 2× round-trip cost (4.69% at $2).', 10, MUT));
  b.push(t(622, 480, '20% of realized profit → reserve. Day −8% / DD −20% halts.', 10, MUT));
  b.push(t(36, 650, 'Research/education only — not financial advice. Live execution exists but is dry-run by default.', 9.5, MUT));
  writeFileSync('docs/screenshots/02_results.svg', svg(b));
}
console.log('compact svg ok');
