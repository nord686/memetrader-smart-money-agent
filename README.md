# MemeTrader — Autonomous Solana Smart-Money Research & Paper-Trading Agent

**Long Tail Hackathon · AI Agents track** — a grounded agent that scans live Solana DEX pools, investigates who is behind them (holders, insider networks, bundles, wallet funding), pulls **CoinGecko API** market context, and runs a risk-managed **paper trading** portfolio with a daily evidence-backed brief.

> 📹 **Demo video (≤3 min):** [`demo.mp4`](demo.mp4) · **Live X post:** [@itscamera686](https://x.com/itscamera686)
> 🖥 **Dashboard:** [`dashboard.html`](dashboard.html) (static render of the same JSON sample) · **Live agent endpoints:** `https://meme-scan.nord686.workers.dev/paper` · `https://profit-engine-d4ol.onrender.com/latest`

_Research/education only — not financial advice. Paper/shadow data, no live trading by default._

---

## What was built in the hackathon window (from 1 Dec onwards)

The whole agent is **new work built on 15 Dec 2026** for this hackathon. This repo is a clean, self-contained snapshot of the working code (Node ESM modules, zero heavy dependencies; all files sit in the repository root for a one-command run), plus real scan output and screenshots.

- **Market universe & structural gate** — pulls live Solana pools (server radar `/latest` + `/market`, GeckoTerminal trending + top-volume), keeps structurally clean candidates (RugCheck: top-10 non-pool, insider transfer networks, LP lock, mint/freeze; DexScreener: txns, buy/sell ratio, average trade, wash suspicion; GeckoTerminal recent trades).
- **Smart-money layer** — Helius RPC wallet age (`getSignaturesForAddress`) and funding-source tracing (`getTransaction`), shared-funder clusters, top-holder deltas between scans, Conyr free-tier bundle summary + buyer quality, SolSignal KOL convergence (24h accumulation vs distribution).
- **CoinGecko API layer** — market context (tracked market cap, 24h volume, top-10 average 24h change, BTC/ETH/SOL), trending search, and per-token due diligence (rank, market cap, 24h/7d/30d change, ATH drawdown, supply) stored with each idea.
- **Fee-aware decision engine** — expected move must clear 2× round-trip cost (4% + fixed network fees per ticket → 4.69% at $2); regime factor from majors + CoinGecko; multipliers from Conyr bundles (`×0.8` when bundled supply ≥5% or ≥3 bundles) and KOL flow.
- **Paper engine & shadow tracker** — risk tiers that scale with deposit (micro/small/standard), stop/TP/trailing, 20% profit reserve, day-loss and drawdown halts; shadow ideas journal; canonical paper portfolio on Cloudflare Worker + KV (cron every 10 minutes) with `/paper` and `/trades`.
- **Daily brief & dashboard** — Markdown/HTML *Smart-Money Structure Brief* and a static dashboard rendered from the same sample JSON.
- **Live-ready execution module** (dry-run, not enabled) — Jupiter quote/swap, priority-fee send, balance checks, slippage guard, `closeTokenAta` rent reclaim, guarded by env flags; audited our own wallet addresses via RPC (no third-party wallets ever touched).

![Overview](01_overview.svg)
![Paper evidence](02_results.svg)

---

## How CoinGecko API is used

CoinGecko is the **market-context backbone** of every scan and of token due diligence (via the official CoinGecko MCP server, keyless through the Pipeworx gateway — the track accepts the CoinGecko MCP server, SDKs or REST):

| CoinGecko tool | Used for | Where in code |
|---|---|---|
| `get_market_data` (top 25 coins, USD) | tracked market cap, 24h volume, top-10 average 24h change, BTC/ETH/SOL price & 24h change → cross-checks the risk regime (`top-10 avg ≤ −3%` forces risk-off ×0.85) | `coingecko_layer.mjs` `fetchCoingeckoContext()`, `market_scan.mjs` |
| `coingecko_get_trending` | trending search list for narrative context in the brief/dashboard | `coingecko_layer.mjs`, `daily_brief.mjs` |
| `search_coins` + `coingecko_get_coin` | per-token due diligence for deep-shortlist ideas: CoinGecko id, rank, market cap, 24h/7d/30d change, ATH drawdown, supply — stored with the idea (`structure.coingecko`) | `coingecko_layer.mjs` `enrichTokenWithCoinGecko()` |

Results are cached in `coingecko_cache.json` (15 min for context, 24h for token lookups) to keep API usage low. **Attribution:** market data provided by [CoinGecko API](https://www.coingecko.com/en/api) — shown in the brief footer, dashboard footer, and README.

---

## How Solana is used

- **Solana mainnet on-chain data:** Helius RPC (`getSignaturesForAddress` for wallet age, `getTransaction` for first funder), RugCheck (top holders without pools/burn, insider networks, LP lock, total holders, mint/freeze), DexScreener (pools, txns, volume), GeckoTerminal (pools, recent trades), Conyr (bundle summary, buyer quality), SolSignal (KOL wallet trades), plus Jupiter quotes.
- **Solana paper trading engine:** canonical paper portfolio runs on Cloudflare Worker + KV (cron every 10 minutes, `/paper`, `/trades`), with micro/small/standard risk tiers, stop/TP1/TP2/trailing, 20% profit reserve, cooldown and daily/drawdown halts.
- **Live execution (dry-run by default):** Jupiter swap builder, priority-fee send via Helius RPC, balance checks and slippage ≤5%, ATA rent reclaim; enabled only with explicit `LIVE_ENABLED` and funds. **No live trades were made in this hackathon.**
- **Wallet hygiene:** audited our own addresses via RPC (0 SOL, 0 token accounts, $0 dust) — no third-party wallets ever touched.

---

## Quickstart

Requirements: Node.js 18+ (no external npm deps). Run all commands from the repository root.

```bash
# 1) Render the dashboard from the included sample data (no network needed)
node dashboard.mjs . dashboard.html
# open dashboard.html in a browser

# 2) Recreate the daily brief from the included sample data
node daily_brief.mjs            # reads the JSON in this folder, writes briefs/<date>.md and .html

# 3) Run a live scan (uses the public agent radar + CoinGecko MCP + SolSignal; Conyr/Helius optional)
#    Keys go into runtime/*.env (see .env.example and env_load.mjs) — never commit them
node market_scan.mjs            # prints grounded ideas, writes market_ideas.json, updates shadow tracker
node daily_brief.mjs            # regenerates brief from the fresh scan
```

Environment variables (see `.env.example`; **never commit real keys**):

| Variable | Required | Purpose |
|---|---|---|
| `CONYR_API_KEY` | optional | Conyr free tier (`query_buyer_quality`, `query_token_bundle_summary`); without it the Conyr layer is skipped |
| `HELIUS_API_KEY` / `SOLANA_RPC_URL` | optional | Helius RPC for wallet age/funding (script falls back to public Solana RPC) |
| `COINGECKO_MCP_URL` | optional | override CoinGecko MCP gateway URL (default keyless Pipeworx gateway) |
| `MEME_BASE` / `RENDER_BASE` | optional | override radar / price endpoints |

---

## Risk model & guardrails

| Tier | Equity | Risk / trade | Stop | TP | Trailing | Positions | Day halt | DD halt | Reserve of profit |
|---|---|---|---|---|---|---|---|---|---|
| micro | < $25 | 4% | −20% | +50% (sell 50%) / +100% (25%) | 15% | 1 | −8% | −20% | 20% |
| small | < $100 | 3% | −25% | same | 18% | 2 | −5% | −15% | 10% |
| standard | ≥ $100 | 1% | −30% | +50%/+100% ×25% | 18% | 3 | −3% | −10% | 0% |

- Sizing scales with deposit; fee-aware entry requires expected move ≥ 2× round-trip cost; no leverage/margin live without explicit approval.
- Paper/dry-run by default; live requires explicit go-live + real funds.
- No hype-only entries, no fabricated numbers, no fake accounts/sybil, no bypassing KYC/geo/captcha, no third-party wallets.

## Honest results (early sample)

Shadow paper ideas closed: **3** — UEI **+37.3% net** (TP1 + trailing stop), ORDYNALS **−38.3%**, ORDILINK **−43.6%**. Profit factor **0.46**, win rate 33%. Canonical paper portfolio: $10 start, realized **+$0.09**, reserve **$0.018**, 2 legacy positions open, halted null. This is a small early sample — the agent's edge is not yet statistically proven; the value demonstrated here is the grounded pipeline, the discipline, and the reproducible evidence trail.

## Repo layout (flat root)

```
market_scan.mjs         main scan: universe → structural gate → CoinGecko/Conyr/KOL layers → fee-aware score → shadow tracker
structure_analyzer.mjs  RugCheck / DexScreener / GeckoTerminal / Helius RPC wallet age, funding & cluster analysis
coingecko_layer.mjs     CoinGecko API (MCP): market context, trending, token due diligence
conyr_layer.mjs         Conyr free tier: bundle summary + buyer quality
kol_layer.mjs           SolSignal KOL convergence (24h)
daily_brief.mjs         Markdown/HTML Smart-Money Structure Brief
dashboard.mjs           static dashboard generator from JSON
env_load.mjs            loads local runtime/*.env keys (never committed)
config.json             risk tiers & parameters
market_ideas.json, paper_ideas.json, paper_state.json, server_trades.json, brief.md   real sample output
dashboard.html, 01_overview.svg, 02_results.svg, demo.mp4
render_svg.mjs, make_compact_svg.mjs   dev tools used to render the vector screenshots from the sample
```

## Disclaimer & license

Research/education only — not financial advice. Past structure/paper performance does not guarantee future returns. Always do your own research; never risk more than you can lose. MIT License.
