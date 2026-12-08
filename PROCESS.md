# How Paper vs Real was built

A sanitised process note (no credentials, no internal infrastructure details).

## Approach

1. **Validation before build.** The CoinGecko Analyst endpoints the product depends on (wallet balances, wallet PnL, token top pools, pool listings, simple price with NGN) were exercised live against real wallets first. The exit model was hand-verified against raw constant-product arithmetic on real tokens before any UI existed.
2. **Sample selection by evidence, not by outcome tuning.** Two sample wallets were chosen from publicly observable data:
   - The clean wallet was found in CoinGecko's published trade data for the deepest genuine SOL/USDC pool, then screened so that every position is small relative to genuine pool depth — its small haircuts are produced naturally by the model.
   - The messy wallet is a real wallet dominated by one large thin-pool holding plus an unpriceable holding.
   - An earlier clean candidate (a ~$131M USDC whale) was rejected: no honest single-pool model can give a position many times larger than the deepest genuine pool a small haircut, and the model was not tuned to make it look better.
3. **Pool-selection refinement.** CoinGecko's top pools for major tokens turned out to be polluted by lookalike pools (for example "STELLAR / USDC" pairs with billions in reported reserves, where USDC is only the quote against a fake base token). The shipped rule: a pool counts only if the counterparty token, identified by mint address (never name or ticker), is a canonical settlement asset (WSOL, USDC or USDT). This rule is general — it applies to every held token, with no per-token special cases.
4. **Build.** Next.js 15 / React 19, a single server-side API route, the CoinGecko key held only as a server-side environment variable, a short in-memory cache, and parallel pool fetches with a concurrency limit.
5. **Independent evaluation, then remediation.** The shipped product was evaluated end to end (functional tests, model hand-checks, accessibility contrast computation, security and privacy review). The findings were fixed in a dedicated remediation pass: native SOL is now modelled through the WSOL pool; the headline numbers carry an exact reconciliation; implausible upstream profit/loss figures are suppressed with an explanation; a "Severe" status tier was added above 40% haircut; the API route gained in-flight deduplication, a per-IP rate limit, bounded caching, sanitised errors and upstream timeouts; accessibility fixes covered contrast, live-region announcements, focus management and print layout; and an automated test suite (model arithmetic, pool selection, status boundaries, reconciliation identity, cache bounds) plus a working ESLint setup were added.

## Principles held throughout

- Model honesty over presentation: numbers are never tuned to look better; when data cannot support a figure, the product says so instead of guessing.
- Every figure in the UI can be recomputed by hand from the stated model and the pool data shown.
- The API key never leaves the server side and never appears in the repository.
