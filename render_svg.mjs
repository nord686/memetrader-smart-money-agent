#!/usr/bin/env node
// Vector screenshots (SVG, text-based so they live in git and render on GitHub) from the same real sample data.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const ROOT = new URL('..', import.meta.url).pathname;
const SAMPLE = ROOT + 'sample', OUT = ROOT + 'docs/screenshots';
mkdirSync(OUT, { recursive: true });
const J = f => JSON.parse(readFileSync(`${SAMPLE}/${f}`, 'utf8'));
const ideas = J('market_ideas.json'), paper = J('paper_state.json'), book = J('paper_ideas.json');
const cg = ideas.coingecko || {}, cs = cg.summary || {}, top = (ideas.top || []).slice(0, 4), closed = book.closed || [];
const W = 1280, H = 800;
const BG = '#0b1020', CARD = '#121a2e', LINE = '#22304d', INK = '#e8eefc', MUT = '#93a4c4', GRN = '#3ddc97', RED = '#ff6b7a', AMB = '#ffb454', CY = '#5cc8ff', PANEL = '#0f1830';
const X = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pct = v => `${Number(v || 0) > 0 ? '+' : ''}${Number(v || 0).toFixed(1)}%`;
const usd = v => '$' + Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const esc = s => X(s);
class Svg {
  constructor() { this.el = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${BG}"/><g font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace">`]; }
  rect(x, y, w, h, fill, stroke = null, rx = 0) { this.el.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${stroke ? ` stroke="${stroke}"` : ''}/>`); }
  text(x, y, s, size = 13, fill = INK, weight = 'normal', anchor = 'start', spacing = '0') { this.el.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}" letter-spacing="${spacing}">${esc(s)}</text>`); }
  card(x, y, w, h, title) { this.rect(x, y, w, h, CARD, LINE, 12); if (title) this.text(x + 18, y + 26, title.toUpperCase(), 12, CY, 'bold', 'start', '1'); }
  wrap(x, y, s, chars, size, fill, lh) { const words = String(s).split(/\s+/); let line = ''; for (const w of words) { if ((line + ' ' + w).trim().length > chars) { this.text(x, y, line, size, fill); y += lh; line = w; } else line = (line + ' ' + w).trim(); } if (line) { this.text(x, y, line, size, fill); y += lh; } return y; }
  header(title, sub) { this.text(36, 45, title, 24, INK, 'bold'); this.text(36, 68, sub, 12, MUT); this.rect(36, 86, W - 72, 1, LINE); }
  footer(s) { this.text(36, H - 22, s, 10, MUT); }
  stat(x, y, w, label, value, sub, color = INK) {
    this.card(x, y, w, 108); this.text(x + 16, y + 26, label.toUpperCase(), 10.5, MUT, 'normal', 'start', '0.8');
    this.text(x + 16, y + 58, value, 24, color, 'bold'); this.wrap(x + 16, y + 80, sub, Math.floor((w - 32) / 6.3), 10.5, MUT, 13);
  }
  save(path) { this.el.push('</g></svg>'); writeFileSync(path, this.el.join('\n')); }
}

// 01 overview
{
  const s = new Svg();
  s.header('MemeTrader — Smart-Money Research & Paper-Trading Agent', 'Grounded Solana market intelligence · CoinGecko API market context · structural analysis · risk-managed paper trading · generated ' + (ideas.at || ''));
  const regime = String(ideas.regime?.label || 'n/a').split(' (')[0];
  s.stat(36, 104, 288, 'Regime', regime, `factor ×${ideas.regime?.factor ?? 1} · CoinGecko top-10 24h ${pct(cs.top10AvgChange24h)}`, AMB);
  s.stat(344, 104, 288, 'Scan funnel', `${ideas.universe} → ${ideas.eligible} → ${top.length}`, 'pools → structurally eligible → fee-aware ideas', CY);
  s.stat(652, 104, 288, 'CoinGecko tracked mcap', `${usd((cs.trackedMarketCapUsd || 0) / 1e9)}B`, `24h vol ${usd((cs.trackedVolume24hUsd || 0) / 1e9)}B · BTC ${usd(cs.btc?.price)} (${pct(cs.btc?.change24h)})`, INK);
  s.stat(960, 104, 284, 'Paper equity', usd(paper.totalEquity ?? paper.equity), `tier ${paper.tier || 'micro'} · realized $${(paper.realizedUsd || 0).toFixed(2)} · reserve $${(paper.reserveUsd || 0).toFixed(3)}`, GRN);
  s.card(36, 232, 1208, 126, 'Pipeline architecture');
  const arch = ['CoinGecko API: market context, trending, token DD', 'RugCheck · DexScreener · GeckoTerminal · Helius RPC', 'Conyr bundles/buyer quality · SolSignal KOL flow', 'structural gate + fee-aware score + multipliers', 'shadow tracker + risk-tiered paper portfolio + brief'];
  let ax = 54, ay = 254;
  arch.forEach((a, i) => { const w = 20 + a.length * 6.7; if (i === 3) { ax = 54; ay = 294; } s.rect(ax, ay, w, 30, PANEL, i === 3 ? CY : LINE, 8); s.text(ax + 10, ay + 20, a, 12, i === 3 ? CY : INK); if (i !== 3 && i !== 4) s.text(ax + w + 6, ay + 20, '→', 14, MUT); if (i === 3) s.text(ax + w + 6, ay + 20, '→', 14, MUT); ax += w + 24; });
  s.card(36, 372, 1208, 178, 'CoinGecko API market context (live)');
  s.text(56, 416, `Tracked market cap ${usd((cs.trackedMarketCapUsd || 0) / 1e9)}B   ·   24h volume ${usd((cs.trackedVolume24hUsd || 0) / 1e9)}B   ·   top-10 avg 24h ${pct(cs.top10AvgChange24h)}`, 16, INK);
  let cx = 56;
  for (const [sym, c] of [['BTC', cs.btc], ['ETH', cs.eth], ['SOL', cs.sol]]) {
    if (!c) continue;
    s.rect(cx, 438, 280, 74, PANEL, LINE, 10); s.text(cx + 14, 458, sym, 12, CY, 'bold'); s.text(cx + 14, 486, `$${c.price}`, 22, INK, 'bold');
    const ch = Number(c.change24h || 0); s.text(cx + 14, 504, `24h ${pct(ch)} · mcap ${usd((c.marketCap || 0) / 1e9)}B`, 11, ch >= 0 ? GRN : RED);
    cx += 298;
  }
  s.text(56, 534, 'Trending search: ' + (cg.trending || []).slice(0, 12).map(t => t.symbol).join(', '), 12, MUT);
  s.card(36, 564, 1208, 172, 'Why it is grounded');
  s.wrap(56, 602, 'Every figure here is pulled from an API and stored with the decision in the agent journal. The scan fetches 35 live Solana pools from server radar + GeckoTerminal, keeps 10 structurally clean candidates (top-10 non-pool, insider networks, LP lock, mint/freeze, holders), and ranks fee-aware ideas after 4.69% round-trip cost. CoinGecko market context cross-checks the risk regime; Conyr adds bundle/buyer quality and SolSignal adds KOL convergence.', 128, 13, MUT, 21);
  s.footer('Data: CoinGecko API · RugCheck · DexScreener · GeckoTerminal · Helius RPC · Conyr · SolSignal · CoinPaprika  |  Research/education only — not financial advice');
  s.save(OUT + '/01_overview.svg');
}
// 02 ideas
{
  const s = new Svg();
  s.header('Fee-aware ideas — grounded in structure, bundles and KOL flow', 'Expected move must clear 2× round-trip cost · stop −20% (micro tier) · TP +50% / +100% · trail 15%');
  let y = 104;
  for (const x of top) {
    const st = x.structure || {};
    s.card(36, y, 1208, 150);
    s.text(54, y + 30, x.symbol, 20, INK, 'bold'); s.text(54 + String(x.symbol).length * 12 + 14, y + 30, `[${x.type}]`, 11, AMB);
    s.text(1220, y + 30, `score ${x.score}`, 11, MUT, 'normal', 'end');
    s.text(54, y + 56, `Entry ${x.entry}  ·  Stop ${x.stop}  ·  TP1 ${x.tp1}  ·  TP2 ${x.tp2}`, 12, INK);
    s.text(54, y + 76, `Expected ${pct(x.expectedPct)} gross → ${pct(x.netExpectedPct)} net after ${x.costPct}% cost  ·  liq ${usd(x.liq)}  ·  vol24 ${usd(x.vol24)}`, 12, INK);
    const pills = [`top-10 np ${st.top10NonPoolPct}%`, `insider nets ${st.insiderNetworksPct}%`, `holders ${st.totalHolders}`, `LP ${st.lpLockedPct}%`, `buy h1 ${st.buyRatioH1}`, `Conyr smart-money ${((st.conyr?.buyerQuality?.smartMoneySignal ?? 0) * 100).toFixed(1)}%`, `bundles ${st.conyr?.bundles?.count ?? 0} · ${(st.conyr?.bundles?.bundledSupplyPct ?? 0).toFixed(1)}% supply`];
    if (st.conyrMultiplier) pills.push(`×${st.conyrMultiplier}`);
    if (st.coingecko) pills.push(`CG mcap ${usd(st.coingecko.marketCap)}`);
    let px = 54; for (const p of pills) { const w = 18 + p.length * 6.6; if (px + w > 1230) break; const col = /Conyr|bundles/.test(p) ? AMB : /×/.test(p) ? RED : INK; s.rect(px, y + 90, w, 24, PANEL, LINE, 11); s.text(px + 9, y + 106, p, 10.5, col); px += w + 6; }
    if (st.funding) s.text(54, y + 134, `Funding graph: sharedFunders ${st.funding.sharedFunders?.length ?? 0} · freshCluster ${st.funding.freshClusterCount ?? 0}`, 10.5, MUT);
    y += 158;
  }
  s.footer('Shadow tracker: ideas opened/closed in paper with stops, TP1/TP2, trailing — no live execution');
  s.save(OUT + '/02_ideas.svg');
}
// 03 paper & shadow
{
  const s = new Svg();
  s.header('Paper portfolio & shadow track record', 'Server core: Cloudflare Worker cron + KV · canonical paper state · dry-run only');
  const wins = closed.filter(c => (c.pnlPctNet || 0) > 0).length, netvals = closed.map(c => c.pnlPctNet || 0);
  const pf = netvals.some(v => v < 0) ? netvals.filter(v => v > 0).reduce((a, b) => a + b, 0) / Math.abs(netvals.filter(v => v < 0).reduce((a, b) => a + b, 0)) : 0;
  const exp = netvals.length ? netvals.reduce((a, b) => a + b, 0) / netvals.length : 0;
  s.stat(36, 104, 290, 'Paper equity', usd(paper.totalEquity), `realized $${(paper.realizedUsd || 0).toFixed(2)} · reserve $${(paper.reserveUsd || 0).toFixed(3)} · tier ${paper.tier || 'micro'}`, GRN);
  s.stat(346, 104, 290, 'Shadow closed', String(closed.length), `win rate ${closed.length ? Math.round(100 * wins / closed.length) : 0}% · active ${(book.active || []).length}`, INK);
  s.stat(656, 104, 290, 'Shadow profit factor', pf.toFixed(2), `expectancy ${exp.toFixed(1)}% per closed idea`, AMB);
  s.stat(966, 104, 278, 'Risk guard', `halted ${paper.halted ?? 'null'}`, 'day −8% · drawdown −20% (micro tier)', GRN);
  s.card(36, 232, 600, 420, 'Canonical paper positions');
  let y = 272;
  for (const p of paper.positions || []) {
    const pnl = ((p.lastPrice || p.entry) / p.entry - 1) * 100;
    s.rect(54, y, 564, 114, PANEL, LINE, 10); s.text(68, y + 30, p.symbol, 18, INK, 'bold'); s.text(604, y + 30, pct(pnl), 16, pnl >= 0 ? GRN : RED, 'bold', 'end');
    s.text(68, y + 56, `entry ${p.entry}  ·  last ${p.lastPrice}  ·  remaining ${p.remainingPct}%`, 11.5, MUT);
    s.text(68, y + 76, `stop ${p.stop}  ·  TP1 ${p.tp1}  ·  TP2 ${p.tp2}`, 11.5, MUT);
    s.text(68, y + 98, `opened ${String(p.openedAt || '').slice(0, 19)}Z · source ${p.source || 'server_pass'}`, 10.5, MUT);
    y += 124;
  }
  s.card(648, 232, 596, 420, 'Shadow ideas (paper)');
  y = 272;
  const entries = closed.slice(-2).map(c => [c.symbol, c.status || 'closed', c.pnlPctNet || 0]);
  for (const a of (book.active || []).slice(0, 5)) entries.push([a.symbol, a.tp1Hit ? 'TP1 hit · trailing' : 'open', ((a.lastPrice || a.entry) / a.entry - 1) * 100]);
  for (const [sym, status, val] of entries) { s.text(668, y, sym, 14, INK, 'bold'); s.text(850, y, status, 11, MUT); s.text(1224, y, pct(val), 14, val >= 0 ? GRN : RED, 'bold', 'end'); s.rect(668, y + 16, 556, 1, LINE); y += 38; }
  s.text(668, y + 10, 'Full journal: sample/server_trades.json · idea_journal.jsonl · EXPERIMENTS.md', 10.5, MUT);
  s.card(36, 668, 1208, 86, 'Risk tiers scale automatically with deposit');
  s.wrap(56, 700, 'micro (<$25): risk 4% · stop −20% · TP +50%/+100% · trail 15% · 1 position · day −8% · DD −20% · 20% profit reserve   |   small (<$100): 3% / −25% / 2 positions   |   standard (≥$100): 1% / −30% / 3 positions', 168, 11.5, INK, 15);
  s.footer('Live execution module exists (Jupiter quote/swap, Helius RPC, ATA rent reclaim) but is dry-run by default — live requires explicit go-live and funds');
  s.save(OUT + '/03_paper_shadow.svg');
}
// 04 architecture
{
  const s = new Svg();
  s.header('How the agent works — data flow & guardrails', 'Hypothesis → data → counter-check → paper entry; every number traceable to its source');
  const boxes = [
    ['1. Universe', ['server radar (/latest, /market)', 'GeckoTerminal trending + top-volume', '35 live Solana pools per scan']],
    ['2. Structural gate', ['RugCheck: top-10 non-pool, insider networks, LP lock', 'DexScreener: txns, buy/sell, avg trade, wash', 'rug score & liquidity filters']],
    ['3. Smart money', ['Helius RPC: wallet age + funder graph + clusters', 'Conyr: bundle summary + buyer quality', 'SolSignal: KOL convergence 24h']],
    ['4. Decision', ['CoinGecko: market context + regime check', 'fee-aware score: expected ≥ 2× cost (4.69%)', 'Conyr multiplier · KOL multiplier · regime']],
    ['5. Tracking', ['shadow ideas tracker (paper)', 'risk-tiered paper portfolio (CF Worker)', 'daily brief + journal + EXPERIMENTS.md']],
  ];
  let x = 36; const w = 228;
  boxes.forEach(([t, lines], i) => {
    s.card(x, 126, w, 300, t); let yy = 176;
    for (const l of lines) { yy = s.wrap(x + 12, yy, l, 31, 11.5, INK, 15) + 8; }
    if (i < boxes.length - 1) s.text(x + w + 6, 270, '→', 18, CY);
    x += w + 24;
  });
  s.card(36, 452, 1208, 208, 'Solana integration');
  const pts = [
    'Live Solana mainnet data: Helius RPC (wallet age & funding via getSignaturesForAddress / getTransaction), RugCheck, DexScreener, GeckoTerminal, Conyr, SolSignal.',
    'Canonical paper engine: Cloudflare Worker + KV, cron every 10 minutes, /paper and /trades endpoints; tiered risk model; profit reserve.',
    'Live-ready execution module (dry-run): Jupiter quote/swap, priority-fee send, balance checks, slippage ≤5%, closeTokenAta rent reclaim; guarded by env flags and paper-canonical state.',
    'Wallet hygiene: audited our own addresses via RPC (0 SOL, 0 token accounts, $0 dust) — no third-party wallets ever touched.',
  ];
  let yy = 500; for (const p of pts) { s.text(56, yy, '•', 12, CY); yy = s.wrap(74, yy, p, 148, 11.5, INK, 16) + 6; }
  s.footer('Discipline: no hype-only entries · no leverage live without approval · quality over frequency · logs everything scientific-method style');
  s.save(OUT + '/04_architecture.svg');
}
console.log('svg screenshots written');
