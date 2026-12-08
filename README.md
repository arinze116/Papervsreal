# Paper vs Real: Solana Wallet Reality Check

Paper vs Real works at wallet level: one address in, every holding modelled in one pass, including the trapped/unpriceable bucket token-level tools don't centre. Token-level tools such as Fillable answer "what is this one token position worth if I exit it?" Paper vs Real answers the wallet-level question a holder, trader or treasurer actually starts with: "what is this whole wallet worth on paper, what could I modelled-exit for across all of it, and how much is trapped?" Paste any Solana wallet address (no wallet connect, no signing) and you get three headline numbers — Paper value, Modelled exit value, Trapped value — in USD with an NGN toggle, plus a per-token table with paper value, modelled exit value, haircut and a status chip (Liquid / Thin / Severe / Dead / Unpriceable / No pool data / Pool data unavailable). Status labels are Paper vs Real's own computations, not CoinGecko fields.

## What it does

- Paste any Solana wallet address → wallet-level reality check in one pass.
- Per-token exit model: constant-product price impact against each token's deepest *suitable* CoinGecko pool only (pool selection rule below). For paper value V and pool total reserve R, exit = (R/2 × V) / ((R/2) + V).
- Pool selection rule (general, not token-specific): a pool is suitable only if the counterparty token — identified by mint address, never by name or symbol, because lookalikes share both — is a canonical settlement asset (WSOL, USDC or USDT, by their canonical Solana mints). Pools where the held token is the base against a settlement quote are preferred; pools where the held token is the quote against a settlement base are accepted next. Pools against any other mint are excluded, however large their reported reserve. This matters in practice: CoinGecko's top pools for the USDC mint are spoofed pairs ("STELLAR / USDC", "MONERO / USDC", "GRAM / USDC") in which USDC is only the quote against a fake base token, with reported reserves in the billions — modelling an exit through them is not defensible, so they are never used.
- Trapped value = paper value of Dead holdings (modelled exit ≈ 0). Unpriceable holdings (CoinGecko returns no USD price) are counted and shown with their token balances — no USD value is possible for them, and that is the point.
- PnL summary (realized / unrealized) from CoinGecko's wallet PnL endpoint.
- Shareable report: the same page with `?w=<address>`, print-friendly.
- Two sample wallets on the home page: a Clean wallet (a stablecoin-and-SOL wallet — USDC, wrapped SOL, USDT and other major stablecoins, ~$224k paper value, modelled exit ~96% of paper under the pool selection rule) and a Messy wallet (a large thin-pool holding plus an unpriceable holding). The Clean wallet address was found in CoinGecko's published trade data for the deepest genuine SOL/USDC pool (it appears as a trader in that pool) and was selected because its positions are small relative to genuine pool depth, so its small haircuts are produced naturally by the model — see PROCESS.md for the selection process. It replaces an earlier clean sample (~$131.5M USDC) whose position dwarfed genuine pool depth and could not be modelled honestly at wallet level.

## Setup

```bash
npm install
cp .env.example .env.local   # then set COINGECKO_API_KEY to a CoinGecko Analyst (Pro) key
npm run dev                  # http://localhost:3000
npm run build && npm start   # production
```

The API key is used only in server-side API routes (`src/app/api/check/route.ts` via `src/lib/check.ts`). It is never sent to the client. `.env.local` is gitignored.

## How CoinGecko API is used

Base: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`, server-side only.

- `GET /onchain/wallets/{address}/balances?networks=solana` — wallet holdings: total value, per-token balance, price, value (nullable) and pool reserve data.
- `GET /onchain/wallets/{address}/pnl?networks=solana` — total realized and unrealized PnL in USD.
- `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` — each token's top pools; the deepest *suitable* pool (see the pool selection rule above; suitability is judged from each pool's base/quote token mint addresses in the response relationships) drives the exit model. If no top pool is suitable, `GET /onchain/networks/solana/tokens/{mint}/pools?page=1..2` is searched before giving up. Fetched in parallel with a concurrency limit, with a ~60s in-memory cache and graceful per-token fallback ("No pool data", excluded from the exit total, never fabricated).
- `GET /simple/price?ids=solana,usd-coin&vs_currencies=usd,ngn` — NGN-per-USD rate derived from the USDC NGN/USD prices for the USD/NGN toggle.

Attribution: "Data by CoinGecko API" appears on every view, alongside the full assumptions box.

## How Solana is used

- Input is a Solana wallet address (base58, validated for format/length). No wallet connection, no signing, no transactions — read-only analysis.
- All holdings analysed are Solana onchain data served through CoinGecko's `solana` network: SPL token holdings, balances, prices and Solana DEX pool reserves.
- The exit model reasons about Solana DEX pool liquidity (deepest suitable pool per SPL token mint) to estimate price impact at the wallet's actual position sizes.

## Assumptions (shown in the app on every view)

Exit values are modelled estimates: constant-product price impact against each token's deepest suitable CoinGecko pool only; no routing across pools; before fees and slippage beyond the model; pool data timestamped; balances cover the top 50 holdings by value; status labels are Paper vs Real's own computations, not CoinGecko fields. Pool selection: a pool only counts if the token on the other side is a canonical settlement asset — SOL, USDC or USDT, identified by mint address, never by name or ticker. Pools against lookalike tokens that merely borrow a famous name are excluded, however large their reported reserves, because an exit through them is not a real exit.

## Screenshots

Home page with the two sample wallet buttons:

![Home page](docs/screenshots/home-desktop.png)

Clean wallet results — paper value, modelled exit value, and the reconciliation of the two:

![Clean wallet results](docs/screenshots/clean-results-desktop.png)

Messy wallet results — the melt, the price-sanity flag, and the reconciliation:

![Messy wallet results](docs/screenshots/messy-results-desktop.png)

Mobile home page:

![Mobile home page](docs/screenshots/home-mobile.png)

Captured from the production build with live CoinGecko data. The demo video (≤3 minutes) follows [DEMO-SCRIPT.md](DEMO-SCRIPT.md); the build process is documented in [PROCESS.md](PROCESS.md).

## Tests

```bash
npm test        # node:test suite: model arithmetic, pool selection, status boundaries, reconciliation, cache bounds
npm run lint    # ESLint (Next.js config)
npx tsc --noEmit
```

## Operational notes

- `/api/check` deduplicates concurrent identical checks (one upstream fan-out), applies a per-IP rate limit of 20 checks per 10 minutes (returning a `RATE_LIMITED` JSON error), and briefly caches upstream failures. These limits are held in memory **per serverless instance**, so they bound abuse of an instance rather than acting as a global quota.
- Error responses are sanitised: generic codes (`INVALID_ADDRESS`, `RATE_LIMITED`, `UPSTREAM_ERROR`, `CONFIG_ERROR`) with safe messages; upstream detail is logged server-side only.
- A Content-Security-Policy and `Cache-Control: private, no-store` on API responses are set in `next.config.mjs` / the API route.

## Hackathon

Built for Long Tail: CoinGecko API x Superteam — Trading & Financial Markets track.
