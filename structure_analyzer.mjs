// Structural + smart-money signal layer (v1). Free sources only:
// - Rugcheck report: holders (pool-adjusted), insider networks, LP lock, authorities, holders count.
// - DexScreener pair: txns buy/sell pressure, volume acceleration, avg trade size (wash proxy), age.
// - GeckoTerminal recent trades: wallet net flows / repeat accumulators (shortlist only).
// - Solana RPC getSignaturesForAddress: wallet age proxy (shortlist only, cached).
// Outputs structural metrics, hard eligibility, flags, and a score multiplier for market_scan.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const RUG = 'https://api.rugcheck.xyz/v1/tokens/';
const DEX = 'https://api.dexscreener.com/latest/dex/tokens/';
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const RPC_URL = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const BURN = '11111111111111111111111111111111';
const CACHE_TTL = 5 * 60 * 1000;
const WALLET_TTL = 24 * 60 * 60 * 1000;

const r2 = x => Math.round(x * 100) / 100;
const now = () => Date.now();

async function jget(url, ms = 15000) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function rpc(method, params) {
  const r = await fetch(RPC_URL(), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error('RPC HTTP ' + r.status);
  const j = await r.json();
  if (j.error) throw new Error('RPC ' + (j.error.message || 'error'));
  return j.result;
}

function loadJSON(file, dflt) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : dflt; } catch { return dflt; }
}
const cache = loadJSON('structure_cache.json', {});
const walletCache = loadJSON('wallet_cache.json', {});
const holderSnaps = loadJSON('holder_snapshots.json', {});
let holderDirty = false;
let cacheDirty = false, walletDirty = false;

async function pool(fn, items, limit = 4) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k]); } catch (e) { out[k] = { error: String(e?.message || e) }; } }
  });
  await Promise.all(workers);
  return out;
}

// --- Stage A: cheap structural snapshot (rugcheck + dexscreener), cached 5 min ---
async function cheapSnapshot(address) {
  const c = cache[address];
  if (c && now() - c.at < CACHE_TTL) return c;
  let rug = null, dex = null, err = null;
  try { rug = await jget(RUG + address + '/report'); } catch (e) { err = 'rug:' + e.message; }
  try {
    const d = await jget(DEX + address);
    const pairs = (d.pairs || []).filter(x => x.chainId === 'solana');
    if (pairs.length) {
      pairs.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
      dex = pairs[0];
    }
  } catch (e) { err = (err ? err + ';' : '') + 'dex:' + e.message; }
  const snap = buildSnapshot(address, rug, dex, err);
  cache[address] = { at: now(), ...snap };
  cacheDirty = true;
  return cache[address];
}

function buildSnapshot(address, rug, dex, err = null) {
  const out = {
    address, error: err, at: now(),
    name: null, symbol: null, price: 0, liq: 0, mcap: 0, ageMin: -1, vol24: 0, volH1: 0,
    ch: { m5: 0, m15: 0, h1: 0, h6: 0, h24: 0 }, chSource: 'none',
    txns: null, buyRatioH1: null, buyRatioM5: null, volAccel: null, avgTradeH1: null, liqTurnover: null,
    totalHolders: null, rawTop10Pct: null, top10NonPoolPct: null,
    insiderNetworksPct: 0, insiderNetworksCount: 0, graphInsidersDetected: 0,
    lpLockedPct: null, lpLockedUsd: 0, lpUnlockedUsd: 0, mintAuthActive: null, freezeAuthActive: null, transferFeePct: 0, rugged: false, risks: [],
    creatorBalancePct: 0,
    topHolders: [], poolOwners: [], poolAddress: null, supply: 0,
    washSuspect: false, flags: [], eligible: false, ineligibleReasons: [], multiplier: 1,
  };
  if (dex) {
    const p = dex;
    out.symbol = p.baseToken?.symbol || null; out.name = p.baseToken?.name || null;
    out.price = +p.priceUsd || 0; out.liq = +p.liquidity?.usd || 0;
    out.mcap = +p.marketCap || +p.fdv || 0;
    out.ageMin = p.pairCreatedAt ? Math.round((now() - p.pairCreatedAt) / 60000) : -1;
    out.vol24 = +p.volume?.h24 || 0; out.volH1 = +p.volume?.h1 || 0;
    const pc = p.priceChange || {};
    out.ch = { m5: +pc.m5 || 0, m15: +pc.m15 || 0, h1: +pc.h1 || 0, h6: +pc.h6 || 0, h24: +pc.h24 || 0 };
    out.chSource = 'dexscreener';
    out.txns = p.txns || null;
    const b1 = +(p.txns?.h1?.buys || 0), s1 = +(p.txns?.h1?.sells || 0);
    const b5 = +(p.txns?.m5?.buys || 0), s5 = +(p.txns?.m5?.sells || 0);
    out.buyRatioH1 = b1 + s1 > 0 ? +(b1 / (b1 + s1)).toFixed(3) : null;
    out.buyRatioM5 = b5 + s5 > 0 ? +(b5 / (b5 + s5)).toFixed(3) : null;
    const n1 = b1 + s1;
    out.avgTradeH1 = n1 > 0 ? +(out.volH1 / n1).toFixed(2) : null;
    out.volAccel = out.vol24 > 0 ? +(out.volH1 / (out.vol24 / 24)).toFixed(2) : null;
    out.liqTurnover = out.liq > 0 ? +(out.vol24 / out.liq).toFixed(2) : null;
    if (out.avgTradeH1 !== null && n1 >= 50 && out.avgTradeH1 < 10) out.washSuspect = true;
    if (out.liqTurnover && out.liqTurnover > 100 && (out.avgTradeH1 ?? 99) < 25) out.washSuspect = true;
  }
  if (rug) {
    if (!out.symbol) out.symbol = rug.tokenMeta?.symbol || null;
    if (!out.name) out.name = rug.tokenMeta?.name || null;
    out.rugged = !!rug.rugged;
    out.risks = (rug.risks || []).map(r => r.name || '');
    out.totalHolders = rug.totalHolders ?? null;
    out.graphInsidersDetected = +rug.graphInsidersDetected || 0;
    out.mintAuthActive = !!(rug.token?.mintAuthority ?? rug.mintAuthority);
    out.freezeAuthActive = !!(rug.token?.freezeAuthority ?? rug.freezeAuthority);
    out.transferFeePct = +(rug.transferFee?.pct || 0);
    const supplyRaw = +(rug.token?.supply || 0);
    const decimals = +(rug.token?.decimals ?? 6);
    out.supply = supplyRaw / Math.pow(10, decimals || 0);
    const known = rug.knownAccounts || {};
    const poolOwners = new Set();
    for (const [k, v] of Object.entries(known)) {
      const t = `${v?.type || ''} ${v?.name || ''}`;
      if (/pool|amm|vault|liquidity|market|program/i.test(t)) poolOwners.add(k);
    }
    for (const m of (rug.markets || [])) {
      if (m?.pubkey) out.poolAddress = out.poolAddress || m.pubkey;
      if (m?.liquidityAAccount) poolOwners.add(m.liquidityAAccount);
      if (m?.liquidityBAccount) poolOwners.add(m.liquidityBAccount);
    }
    out.poolOwners = [...poolOwners].slice(0, 50);
    const isPool = o => poolOwners.has(o) || (rug.markets || []).some(m => m.liquidityAAccount === o || m.liquidityBAccount === o || m.pubkey === o);

    const top = (rug.topHolders || []).slice(0, 25).map(h => ({
      owner: h.owner, pct: +(h.pct || 0), insider: !!h.insider,
      pool: isPool(h.owner) || h.owner === BURN,
    }));
    out.topHolders = top.filter(h => !h.pool).slice(0, 12).map(h => ({ owner: h.owner, pct: r2(h.pct), insider: h.insider }));
    out.rawTop10Pct = r2((rug.topHolders || []).slice(0, 10).reduce((a, h) => a + (h.pct || 0), 0));
    out.top10NonPoolPct = r2(top.filter(h => !h.pool).slice(0, 10).reduce((a, h) => a + h.pct, 0));

    const nets = rug.insiderNetworks || [];
    out.insiderNetworksCount = nets.length;
    const holdings = nets.reduce((a, n) => a + (n.currentHolding || 0), 0);
    out.insiderNetworksPct = supplyRaw > 0 ? r2(holdings / supplyRaw * 100) : 0;
    out.creatorBalancePct = supplyRaw > 0 ? r2(((rug.creatorBalance || 0) / supplyRaw) * 100) : 0;

    // LP lock: use the market with the largest locked LP USD (rugcheck lists many zero-reserve dust markets).
    const lpRows = (rug.markets || []).map(m => m?.lp).filter(lp => lp && (lp.lpLockedUSD > 0 || lp.lpLocked > 0));
    lpRows.sort((a, b) => (b.lpLockedUSD || 0) - (a.lpLockedUSD || 0));
    const primaryLp = lpRows[0] || null;
    out.lpLockedPct = primaryLp && primaryLp.lpLockedPct !== null && primaryLp.lpLockedPct !== undefined ? r2(primaryLp.lpLockedPct) : null;
    out.lpLockedUsd = primaryLp ? Math.round(primaryLp.lpLockedUSD || 0) : 0;
    out.lpUnlockedUsd = primaryLp ? Math.round(primaryLp.lpUnlockedUSD || (primaryLp.lpLockedPct < 100 ? (primaryLp.lpLockedUSD || 0) * (100 - primaryLp.lpLockedPct) / Math.max(1, primaryLp.lpLockedPct) : 0)) : 0;
    if (!out.poolAddress) {
      // pool discovery from GeckoTerminal happens in deep stage if needed
    }
  }
  if (out.washSuspect) out.flags.push('wash_suspect');
  if (out.insiderNetworksPct > 10) out.flags.push('insider_networks_gt10');
  if (out.insiderNetworksPct > 25) out.flags.push('insider_networks_gt25');
  if (out.graphInsidersDetected > 50) out.flags.push('insider_graph_gt50');
  if (out.rawTop10Pct !== null && out.rawTop10Pct > 35) out.flags.push('top10_high');
  if (out.top10NonPoolPct !== null && out.top10NonPoolPct > 30) out.flags.push('top10_nonpool_high');
  if (out.lpLockedPct !== null && out.lpLockedPct < 95) out.flags.push('lp_unlocked');
  if (out.mintAuthActive) out.flags.push('mint_authority');
  if (out.freezeAuthActive) out.flags.push('freeze_authority');
  if (out.transferFeePct > 0) out.flags.push('transfer_fee');
  if (out.creatorBalancePct > 1) out.flags.push('creator_holding');
  return out;
}

// Hard eligibility (safety + structure) and score multiplier.
export function evaluateStructure(s, cfg, assetClass = 'meme') {
  const reasons = [];
  const sfy = cfg.safety;
  if (s.error) reasons.push('fetch:' + s.error);
  if (!s.price || s.price <= 0) reasons.push('no_price');
  if (s.liq < Math.max(sfy.min_liquidity_usd, 25000)) reasons.push('liq<' + s.liq);
  if (s.vol24 < sfy.min_volume24h_usd) reasons.push('vol24<' + s.vol24);
  if (s.ageMin < sfy.min_age_minutes) reasons.push('age<' + s.ageMin + 'm');
  if (s.mintAuthActive) reasons.push('mint_authority');
  if (s.freezeAuthActive) reasons.push('freeze_authority');
  if (s.transferFeePct > (sfy.max_sell_tax_pct || 0)) reasons.push('transfer_fee');
  if (s.rugged) reasons.push('rugged_flag');
  if (s.risks.some(r => /mint authority|freeze authority|unlocked|not locked|not burned|low liquidity|honeypot|copycat|transfer fee|blacklist|fee config/i.test(r))) reasons.push('rug_risk');
  if (s.rawTop10Pct !== null && s.rawTop10Pct > sfy.max_top10_holders_pct) reasons.push('top10>' + sfy.max_top10_holders_pct);
  if (s.top10NonPoolPct !== null && s.top10NonPoolPct > 45) reasons.push('top10_nonpool>45');
  if (s.insiderNetworksPct > 25) reasons.push('insider_networks>25%');
  if (assetClass !== 'major' && s.lpLockedPct !== null && s.lpLockedPct < 95) reasons.push('lp_locked<' + s.lpLockedPct);
  if (assetClass !== 'major' && s.lpLockedPct === null) reasons.push('lp_lock_unknown');
  if (assetClass !== 'major' && s.lpLockedPct !== null && (s.lpLockedUsd || 0) < 1000) reasons.push('lp_locked_usd<' + (s.lpLockedUsd || 0));

  let m = 1;
  if (s.insiderNetworksPct > 20) m *= 0.55;
  else if (s.insiderNetworksPct > 10) m *= 0.72;
  else if (s.insiderNetworksPct > 3) m *= 0.88;
  else if (s.insiderNetworksPct <= 0.5) m *= 1.06;
  if (s.graphInsidersDetected > 100) m *= 0.9;
  else if (s.graphInsidersDetected > 20) m *= 0.95;
  if (s.rawTop10Pct !== null && s.rawTop10Pct > 35) m *= 0.85;
  if (s.top10NonPoolPct !== null && s.top10NonPoolPct > 30) m *= 0.85;
  if (s.lpLockedPct !== null && s.lpLockedPct >= 99) m *= 1.03;
  if (s.buyRatioH1 !== null) m *= s.buyRatioH1 >= 1.12 ? 1.06 : s.buyRatioH1 < 0.88 ? 0.9 : 1;
  if (s.volAccel !== null && s.volAccel >= 1.5) m *= 1.03;
  if (s.washSuspect) m *= 0.72;
  if (s.creatorBalancePct > 1) m *= 0.88;
  if (s.txns?.h1 && (s.txns.h1.buys + s.txns.h1.sells) < 20) m *= 0.9; // thin activity
  s.eligible = reasons.length === 0;
  s.ineligibleReasons = reasons;
  s.multiplier = +m.toFixed(3);
  return s;
}

// --- Stage B (deep): recent trades flows + wallet ages (shortlist only) ---
async function gtPoolTrades(poolAddr) {
  if (!poolAddr) return null;
  try {
    const j = await jget(GT + 'pools/' + poolAddr + '/trades', 12000);
    const list = (j.data || []).slice(0, 300);
    if (!list.length) return null;
    const wallets = new Map();
    let buyUsd = 0, sellUsd = 0, anomalous = 0;
    for (const t of list) {
      const a = t.attributes || {};
      const usd = +(a.volume_in_usd || 0);
      const addr = a.tx_from_address;
      if (a.is_anomalous) anomalous++;
      if (a.kind === 'buy') buyUsd += usd; else sellUsd += usd;
      if (!addr) continue;
      const w = wallets.get(addr) || { address: addr, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0 };
      if (a.kind === 'buy') { w.buys++; w.buyUsd += usd; } else { w.sells++; w.sellUsd += usd; }
      wallets.set(addr, w);
    }
    const arr = [...wallets.values()].map(w => ({ ...w, netUsd: +(w.buyUsd - w.sellUsd).toFixed(2), buyUsd: +w.buyUsd.toFixed(2), sellUsd: +w.sellUsd.toFixed(2) }));
    const netBuyers = arr.filter(w => w.netUsd > 0).sort((a, b) => b.netUsd - a.netUsd);
    const netSellers = arr.filter(w => w.netUsd < 0).sort((a, b) => a.netUsd - b.netUsd);
    return {
      n: list.length, uniqueWallets: wallets.size, buyUsd: +buyUsd.toFixed(2), sellUsd: +sellUsd.toFixed(2),
      netBuyUsd: +(buyUsd - sellUsd).toFixed(2), buyRatioUsd: buyUsd + sellUsd > 0 ? +(buyUsd / (buyUsd + sellUsd)).toFixed(3) : null,
      anomalous, repeatBuyers: arr.filter(w => w.buys >= 2 && w.netUsd > 0).length,
      topBuyers: netBuyers.slice(0, 4).map(w => ({ address: w.address, netUsd: w.netUsd, buys: w.buys, sells: w.sells })),
      topSellers: netSellers.slice(0, 3).map(w => ({ address: w.address, netUsd: w.netUsd, buys: w.buys, sells: w.sells })),
    };
  } catch { return null; }
}

export async function walletAge(owner, force = false) {
  const c = walletCache[owner];
  if (!force && c && now() - c.at < WALLET_TTL) return c;
  let res;
  try {
    const sigs = await rpc('getSignaturesForAddress', [owner, { limit: 1000 }]);
    if (!sigs || !sigs.length) res = { ageDays: null, txSample: 0, exact: false, note: 'no_tx' };
    else {
      const oldest = sigs[sigs.length - 1];
      const ageDays = oldest.blockTime ? +((now() / 1000 - oldest.blockTime) / 86400).toFixed(2) : null;
      res = { ageDays, txSample: sigs.length, exact: sigs.length < 1000, note: sigs.length < 1000 ? 'exact_first_tx' : 'lower_bound_1000tx', oldestSig: oldest.signature || null };
    }
  } catch (e) { res = { error: String(e?.message || e).slice(0, 120), ageDays: null, txSample: 0 }; }
  walletCache[owner] = { at: now(), ...(walletCache[owner]?.fundingAt ? { fundingAt: walletCache[owner].fundingAt, funding: walletCache[owner].funding } : {}), ...res };
  walletDirty = true;
  return walletCache[owner];
}

// Who funded a wallet's first transaction (SOL source) + that funder's age. Historic -> cached 7 days.
// A cluster of fresh wallets funded by the same address is a strong insider/team tell.
const FUNDING_TTL = 7 * 24 * 60 * 60 * 1000;
export async function walletFunding(owner) {
  const c = walletCache[owner];
  if (c && c.fundingAt && now() - c.fundingAt < FUNDING_TTL) return c.funding;
  let res;
  try {
    let age = await walletAge(owner);
    // backfill oldestSig for cache entries created before funding trace existed
    if (!age.oldestSig && age.note !== 'no_tx' && !age.error) age = await walletAge(owner, true);
    if (!age.oldestSig) res = { funder: null, sol: 0, note: 'no_sig' };
    else {
      const tx = await rpc('getTransaction', [age.oldestSig, { maxSupportedTransactionVersion: 0, encoding: 'jsonParsed', commitment: 'confirmed' }]);
      if (!tx || !tx.meta) res = { funder: null, sol: 0, note: 'tx_unavailable' };
      else {
        const keys = (tx.transaction?.message?.accountKeys || []).map(k => (typeof k === 'string' ? k : k.pubkey));
        const la = tx.meta.loadedAddresses || {};
        for (const k of [...(la.writable || []), ...(la.readonly || [])]) if (!keys.includes(k)) keys.push(k);
        const pre = tx.meta.preBalances || [], post = tx.meta.postBalances || [];
        let best = null, bestDelta = 0;
        for (let i = 0; i < Math.min(keys.length, pre.length, post.length); i++) {
          const addr = keys[i];
          if (!addr || addr === owner || addr === 'ComputeBudget111111111111111111111111111111') continue;
          if (/11111111111111111111111111111111$/.test(addr) && addr !== '11111111111111111111111111111111') continue;
          const d = post[i] - pre[i];
          if (d < bestDelta) { bestDelta = d; best = addr; }
        }
        if (!best) res = { funder: null, sol: 0, note: 'no_debit_source' };
        else {
          const sol = +((-bestDelta) / 1e9).toFixed(4);
          res = sol > 500 ? { funder: best, sol, note: 'large_source_gt500' } : { funder: best, sol };
        }
      }
    }
  } catch (e) { res = { funder: null, sol: 0, note: 'error:' + String(e?.message || e).slice(0, 80) }; }
  if (walletCache[owner]) { walletCache[owner].fundingAt = now(); walletCache[owner].funding = res; walletDirty = true; }
  return res;
}

async function deepAnalyze(idea, snap, maxWalletLookups = 4) {
  const out = { trades: null, wallets: [], freshTopBuyers: 0, agedAccumulators: 0, freshTopHolders: 0, smartMoneyScore: 0, deepPenalty: 1 };
  let poolAddr = snap.poolAddress;
  if (!poolAddr) {
    // find top pool for base token via GeckoTerminal token pools? skip if absent
    try {
      const j = await jget(GT + 'tokens/' + snap.address + '/pools', 10000);
      poolAddr = j.data?.[0]?.attributes?.address || null;
    } catch {}
  }
  out.trades = await gtPoolTrades(poolAddr);
  const wallets = [];
  const add = (addr, role, extra = {}) => { if (addr && !wallets.some(w => w.address === addr)) wallets.push({ address: addr, role, ...extra }); };
  for (const b of (out.trades?.topBuyers || []).slice(0, 3)) add(b.address, 'net_buyer', { netUsd: b.netUsd, buys: b.buys });
  for (const h of (snap.topHolders || []).slice(0, 3)) if (h.owner !== BURN) add(h.owner, 'top_holder', { pct: h.pct });
  for (const w of wallets.slice(0, maxWalletLookups)) {
    const age = await walletAge(w.address);
    w.ageDays = age.ageDays ?? null; w.txSample = age.txSample ?? 0; w.exact = age.exact ?? false;
    w.fresh = w.ageDays !== null && w.ageDays < 7;
    w.aged = w.ageDays !== null && w.ageDays >= 30;
    out.wallets.push(w);
    if (w.role === 'net_buyer' && w.fresh) out.freshTopBuyers++;
    if (w.role === 'net_buyer' && w.aged) out.agedAccumulators++;
    if (w.role === 'top_holder' && w.fresh) out.freshTopHolders++;
  }
  // Funding trace: who sent the SOL for each wallet's first tx + funder age; detect shared funders (clusters).
  const funders = new Map();
  for (const w of out.wallets) {
    const f = await walletFunding(w.address);
    w.funder = f.funder || null; w.fundedSol = f.sol || 0; w.funderNote = f.note || null;
    if (w.funder && w.funderNote !== 'large_source_gt500') {
      const fa = await walletAge(w.funder);
      w.funderAgeDays = fa.ageDays ?? null;
      const cl = funders.get(w.funder) || { funder: w.funder, funderAgeDays: w.funderAgeDays, wallets: [], freshCount: 0 };
      cl.wallets.push(w.address); if (w.fresh) cl.freshCount++;
      funders.set(w.funder, cl);
    }
  }
  const shared = [...funders.values()].filter(c => c.wallets.length >= 2);
  out.funding = {
    sharedFunders: shared.map(c => ({ funder: c.funder, funderAgeDays: c.funderAgeDays, wallets: c.wallets.length, freshCount: c.freshCount })),
    freshClusterCount: shared.reduce((a, c) => a + c.freshCount, 0),
    unmatched: out.wallets.filter(w => !w.funder).length,
  };
  if (out.trades) {
    // smart money proxy: aged net buyers with real USD flow vs fresh-wallet cluster buying
    out.smartMoneyScore = +(out.agedAccumulators * 1.0 - out.freshTopBuyers * 0.7 - out.funding.freshClusterCount * 0.6).toFixed(2);
    if (out.freshTopBuyers >= 2) out.deepPenalty *= 0.85;
    if (out.freshTopHolders >= 2) out.deepPenalty *= 0.88;
    if (out.funding.freshClusterCount >= 2) out.deepPenalty *= 0.80;
    if (out.agedAccumulators >= 1 && (out.trades.buyRatioUsd ?? 0.5) >= 0.55) out.deepPenalty *= 1.08;
    if ((out.trades.buyRatioUsd ?? 0.5) >= 0.6 && (out.trades.repeatBuyers || 0) >= 2) out.deepPenalty *= 1.04;
    if ((out.trades.anomalous || 0) > out.trades.n * 0.3) out.deepPenalty *= 0.88;
  }
  return out;
}
const funderAgeCache = new Map();

// Main: analyze raw universe [{address, symbol, source, assetClass, gtCh?}]
async function fetchBoostMap() {
  // DexScreener paid boosts (visibility signal): active/total amount per Solana token.
  const map = new Map();
  try {
    const urls = ['https://api.dexscreener.com/token-boosts/top/v1', 'https://api.dexscreener.com/token-boosts/latest/v1'];
    const rs = await Promise.all(urls.map(u => jget(u, 10000).catch(() => [])));
    for (const arr of rs) {
      for (const x of (Array.isArray(arr) ? arr : [])) {
        if (x?.chainId !== 'solana' || !x.tokenAddress) continue;
        const cur = map.get(x.tokenAddress) || { active: 0, total: 0, sources: [] };
        cur.active = Math.max(cur.active, +x.amount || 0);
        cur.total += +x.totalAmount || 0;
        map.set(x.tokenAddress, cur);
      }
    }
  } catch {}
  return map;
}

export async function analyzeUniverse(raw, cfg, { deepN = 5 } = {}) {
  const boostMap = await fetchBoostMap();
  const byAddr = new Map();
  for (const x of raw) if (x?.address && !byAddr.has(x.address)) byAddr.set(x.address, x);
  const entries = [...byAddr.values()];
  const snaps = await pool(async (e) => {
    const rawSnap = await cheapSnapshot(e.address);
    const s = { ...rawSnap };
    if (e.symbol && !s.symbol) s.symbol = e.symbol;
    if (e.gtCh) {
      s.gtCh = e.gtCh; s.gtVolH1 = e.gtVolH1 || 0;
    }
    // Prefer GT 15m change when available (DexScreener lacks m15)
    const ev = evaluateStructure(s, cfg, e.assetClass || 'meme');
    const bo = boostMap.get(e.address);
    if (bo && bo.active > 0) {
      ev.boost = { active: bo.active, total: bo.total };
      ev.flags.push('paid_boost');
    }
    return ev;
  }, entries, 4);
  const out = snaps.filter(Boolean);
  // Top-holder deltas vs previous scan snapshot (new entrants = accumulation; exits = distribution).
  const nowMs = now();
  for (const s of out) {
    const cur = s.topHolders || [];
    if (!cur.length) continue;
    const prev = holderSnaps[s.address];
    if (prev && prev.top && nowMs - prev.at > 5 * 60 * 1000) {
      const p = prev.top, c = {};
      for (const h of cur) c[h.owner] = h.pct;
      const newTop = [], exited = [], increased = [], decreased = [];
      for (const h of cur) {
        if (!(h.owner in p)) newTop.push({ pct: h.pct, insider: h.insider });
        else if (h.pct - p[h.owner] >= 0.25) increased.push({ delta: r2(h.pct - p[h.owner]), pct: h.pct });
        else if (p[h.owner] - h.pct >= 0.25) decreased.push({ delta: r2(h.pct - p[h.owner]), pct: h.pct });
      }
      for (const o of Object.keys(p)) if (!(o in c)) exited.push({ prevPct: p[o] });
      const minutesAgo = Math.round((nowMs - prev.at) / 60000);
      let holdersDelta = null, holdersPerHour = null;
      if (prev.totalHolders != null && s.totalHolders != null) {
        holdersDelta = s.totalHolders - prev.totalHolders;
        holdersPerHour = minutesAgo > 0 ? +(holdersDelta / (minutesAgo / 60)).toFixed(1) : null;
      }
      s.holderDelta = {
        prevAt: new Date(prev.at).toISOString(), minutesAgo,
        newTop: newTop.length, exited: exited.length, increased: increased.length, decreased: decreased.length,
        newTopPctSum: r2(newTop.reduce((a, x) => a + x.pct, 0)),
        exitedPctSum: r2(exited.reduce((a, x) => a + x.prevPct, 0)),
        holdersPrev: prev.totalHolders ?? null, holdersNow: s.totalHolders ?? null, holdersDelta, holdersPerHour,
        detail: { newTop, exited, increased, decreased },
      };
    }
    if (!prev || nowMs - prev.at > 10 * 60 * 1000) {
      const top = {}; for (const h of cur) top[h.owner] = h.pct;
      holderSnaps[s.address] = { at: nowMs, top, totalHolders: s.totalHolders ?? null };
      holderDirty = true;
    }
  }
  if (holderDirty) { try { writeFileSync('holder_snapshots.json', JSON.stringify(holderSnaps)); } catch {} holderDirty = false; }
  // persist cache
  if (cacheDirty) { try { writeFileSync('structure_cache.json', JSON.stringify(cache)); } catch {} cacheDirty = false; }
  return out;
}

export async function deepAnalyzeShortlist(items, cfg, { topN = 5 } = {}) {
  const picks = items.slice(0, topN);
  await pool(async (it) => {
    it.deep = await deepAnalyze(it, it, 4);
    it.deepMultiplier = it.deep?.deepPenalty ?? 1;
  }, picks, 2);
  if (walletDirty) { try { writeFileSync('wallet_cache.json', JSON.stringify(walletCache)); } catch {} walletDirty = false; }
  return picks;
}

export function flushCaches() {
  if (cacheDirty) { try { writeFileSync('structure_cache.json', JSON.stringify(cache)); } catch {} cacheDirty = false; }
  if (walletDirty) { try { writeFileSync('wallet_cache.json', JSON.stringify(walletCache)); } catch {} walletDirty = false; }
}
