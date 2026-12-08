const BASE = "https://pro-api.coingecko.com/api/v3";

export type Status = "Liquid" | "Thin" | "Severe" | "Dead" | "Unpriceable" | "No pool data" | "Pool data unavailable" | "No value";

export interface TokenRow {
  address: string; name: string; symbol: string; balance: string; decimals: number;
  priceUsd: number | null; paperUsd: number | null; exitUsd: number | null;
  haircutPct: number | null; status: Status; reserveUsd: number | null; poolName: string | null;
  note: string | null; outlier: boolean;
}

export interface Reconciliation {
  paperUsd: number; exitUsd: number; haircutLossUsd: number; trappedNetUsd: number;
  noPoolDataPaperUsd: number; poolUnavailablePaperUsd: number; residualUsd: number;
  modelledCount: number; pricedRowCount: number;
}

export interface CheckResult {
  address: string; paperUsd: number; exitUsd: number; trappedUsd: number;
  totalHoldings: number; unpriceableCount: number; noPoolDataCount: number; poolUnavailableCount: number;
  realizedPnlUsd: number | null; unrealizedPnlUsd: number | null; pnlNote: string | null;
  ngnPerUsd: number | null; fetchedAt: string; tokens: TokenRow[];
  reconciliation: Reconciliation; degraded: boolean; warnings: string[];
  knownAddressWarning: string | null;
}

export const NATIVE_SOL_PSEUDO_MINT = "11111111111111111111111111111111";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

/** Map a held-token mint to the mint used for pool selection (PVR-001). */
export function poolMintFor(address: string): string {
  return address === NATIVE_SOL_PSEUDO_MINT ? WSOL_MINT : address;
}

/** Constant-product exit for selling `paper` USD of value into a pool with total reserve `reserveUsd`. */
export function constantProductExit(paper: number, reserveUsd: number): number {
  const half = reserveUsd / 2;
  return (half * paper) / (half + paper);
}

/** Status taxonomy (PVR-014). Boundaries: Dead exit/paper <1%; Liquid haircut <5%; Thin 5–40%; Severe >40%. */
export function statusFor(paper: number | null, exit: number | null): Status {
  if (paper === null) return "Unpriceable";
  if (exit === null) return "No pool data";
  if (paper <= 0) return "No value";
  if (exit / paper < 0.01) return "Dead";
  const haircut = (1 - exit / paper) * 100;
  if (haircut < 5) return "Liquid";
  if (haircut <= 40) return "Thin";
  return "Severe";
}

export class CheckError extends Error {
  code: "CONFIG_ERROR" | "UPSTREAM_ERROR";
  constructor(code: "CONFIG_ERROR" | "UPSTREAM_ERROR", message: string) {
    super(message); this.code = code;
  }
}

/* Bounded LRU result cache (PVR-007): expired entries deleted on read, hard size cap.
   NOTE: in-memory and per serverless instance — limits are per instance, not global. */
const CACHE_CAP = 200;
const cache = new Map<string, { at: number; data: CheckResult }>();
export function cacheGet(address: string): CheckResult | null {
  const hit = cache.get(address);
  if (!hit) return null;
  if (Date.now() - hit.at >= 60_000) { cache.delete(address); return null; }
  cache.delete(address); cache.set(address, hit); // refresh LRU order
  return hit.data;
}
export function cacheSet(address: string, data: CheckResult): void {
  cache.delete(address);
  cache.set(address, { at: Date.now(), data });
  while (cache.size > CACHE_CAP) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}
export function cacheSize(): number { return cache.size; }

/* Short negative cache for upstream failures (PVR-004): 30s. Per instance, in-memory. */
const NEG_TTL_MS = 30_000;
const negCache = new Map<string, { at: number; code: CheckError["code"] }>();

/* In-flight promise memoisation (PVR-004): concurrent identical checks share one fan-out. Per instance. */
const inflight = new Map<string, Promise<CheckResult>>();

interface CgResponse { ok: boolean; status: number; json: () => Promise<unknown> }
type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<CgResponse>;

async function cg(path: string, fetchFn: FetchFn = fetch as unknown as FetchFn): Promise<unknown> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new CheckError("CONFIG_ERROR", "Data service is not configured.");
  let r: CgResponse;
  try {
    r = await fetchFn(BASE + path, { headers: { "x-cg-pro-api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    console.error("upstream fetch failed", e);
    throw new CheckError("UPSTREAM_ERROR", "Wallet data is temporarily unavailable.");
  }
  if (!r.ok) {
    console.error("upstream error status", r.status, "on balances/pool request");
    throw new CheckError("UPSTREAM_ERROR", "Wallet data is temporarily unavailable.");
  }
  return r.json();
}

/*
 * Pool-selection rule (approved refinement, 8 Dec 2026) — general, no mint allowlist for held tokens.
 * A pool is SUITABLE only if the counterparty token — identified by mint address, never by
 * name or symbol — is a canonical settlement asset (WSOL, USDC, USDT canonical mints).
 * Tier 1: held token is BASE vs settlement quote. Tier 2: held token is QUOTE vs settlement base.
 * Within a tier, the deepest suitable pool (max reserve_in_usd) wins.
 */
export const SETTLEMENT_MINTS = new Set([WSOL_MINT, USDC_MINT, USDT_MINT]);

interface PoolLike {
  attributes?: { reserve_in_usd?: unknown; name?: string };
  relationships?: { base_token?: unknown; quote_token?: unknown };
}
export function poolMintId(x: unknown): string | null {
  const id = (x as { data?: { id?: unknown } } | null)?.data?.id;
  return typeof id === "string" ? id.replace(/^solana_/, "") : null;
}
export function selectPool(pools: PoolLike[], mint: string): { reserve: number; name: string } | null {
  let tier1: { reserve: number; name: string } | null = null;
  let tier2: { reserve: number; name: string } | null = null;
  for (const p of pools) {
    const res = Number(p.attributes?.reserve_in_usd || 0);
    if (!(res > 0)) continue;
    const base = poolMintId(p.relationships?.base_token);
    const quote = poolMintId(p.relationships?.quote_token);
    let tier = 0;
    if (base === mint && quote && SETTLEMENT_MINTS.has(quote)) tier = 1;
    else if (quote === mint && base && SETTLEMENT_MINTS.has(base)) tier = 2;
    if (!tier) continue;
    const cand = { reserve: res, name: p.attributes?.name || "" };
    if (tier === 1 && (!tier1 || res > tier1.reserve)) tier1 = cand;
    if (tier === 2 && (!tier2 || res > tier2.reserve)) tier2 = cand;
  }
  const chosen = tier1 || tier2;
  return chosen ? { reserve: chosen.reserve, name: chosen.name } : null;
}

export interface PoolLookup { pool: { reserve: number; name: string } | null; failed: boolean }
async function poolFor(mint: string): Promise<PoolLookup> {
  let failed = false;
  try {
    const j = (await cg(`/onchain/networks/solana/tokens/${mint}?include=top_pools`)) as { included?: PoolLike[] };
    const topPools: PoolLike[] = (j.included || []).filter((x) => (x as { type?: string }).type === "pool");
    const fromTop = selectPool(topPools, mint);
    if (fromTop) return { pool: fromTop, failed: false };
  } catch { failed = true; }
  for (let page = 1; page <= 2; page++) {
    try {
      const lj = (await cg(`/onchain/networks/solana/tokens/${mint}/pools?page=${page}`)) as { data?: PoolLike[] };
      const listed: PoolLike[] = lj.data || [];
      if (!listed.length) break;
      const found = selectPool(listed, mint);
      if (found) return { pool: found, failed };
    } catch { failed = true; break; }
  }
  return { pool: null, failed };
}

const KNOWN_NON_WALLETS: Record<string, string> = {
  [USDC_MINT]: "This address is the USDC token mint, not a wallet. The figures below describe the mint account's own holdings, not a person's wallet.",
  [USDT_MINT]: "This address is the USDT token mint, not a wallet. The figures below describe the mint account's own holdings, not a person's wallet.",
  [WSOL_MINT]: "This address is the Wrapped SOL token mint, not a wallet. The figures below describe the mint account's own holdings, not a person's wallet.",
  [NATIVE_SOL_PSEUDO_MINT]: "This address is the Solana System Program, not a wallet. The figures below describe that program account, not a person's wallet.",
};
export function knownAddressWarningFor(address: string): string | null {
  return KNOWN_NON_WALLETS[address] ?? null;
}

/** PnL sanity bound (PVR-002): suppress when |PnL| > 10x paper value (or paper is 0 and PnL is non-zero). */
export const PNL_BOUND_MULTIPLE = 10;
export function pnlPlausible(realized: number | null, unrealized: number | null, paper: number): boolean {
  if (realized === null && unrealized === null) return true;
  if (paper <= 0) return (realized ?? 0) === 0 && (unrealized ?? 0) === 0;
  const bound = PNL_BOUND_MULTIPLE * paper;
  return Math.abs(realized ?? 0) <= bound && Math.abs(unrealized ?? 0) <= bound;
}

/** Exact-by-construction reconciliation (PVR-003). Categories are mutually exclusive per row;
    residual is defined as whatever remains, so the components sum exactly to paperUsd. */
export function buildReconciliation(paperUsd: number, rows: TokenRow[]): Reconciliation {
  let exitUsd = 0, haircutLossUsd = 0, trappedNetUsd = 0, noPoolDataPaperUsd = 0, poolUnavailablePaperUsd = 0, modelledCount = 0, pricedRowCount = 0;
  for (const t of rows) {
    if (t.paperUsd === null) continue;
    pricedRowCount++;
    if (t.status === "No pool data") { noPoolDataPaperUsd += t.paperUsd; continue; }
    if (t.status === "Pool data unavailable") { poolUnavailablePaperUsd += t.paperUsd; continue; }
    if (t.exitUsd != null) {
      modelledCount++;
      exitUsd += t.exitUsd;
      if (t.status === "Dead") trappedNetUsd += t.paperUsd - t.exitUsd;
      else haircutLossUsd += t.paperUsd - t.exitUsd;
    }
  }
  const accounted = exitUsd + haircutLossUsd + trappedNetUsd + noPoolDataPaperUsd + poolUnavailablePaperUsd;
  return {
    paperUsd, exitUsd, haircutLossUsd, trappedNetUsd, noPoolDataPaperUsd, poolUnavailablePaperUsd,
    residualUsd: paperUsd - accounted, modelledCount, pricedRowCount,
  };
}

async function doCheck(address: string): Promise<CheckResult> {
  const [bal, pnl, price] = await Promise.allSettled([
    cg(`/onchain/wallets/${address}/balances?networks=solana`),
    cg(`/onchain/wallets/${address}/pnl?networks=solana`),
    cg(`/simple/price?ids=solana,usd-coin&vs_currencies=usd,ngn`),
  ]);
  if (bal.status === "rejected") throw bal.reason;
  const balVal = bal.value as { data?: { attributes?: { balances?: unknown[]; total_value_usd?: unknown; total_holdings?: unknown } } };
  const attrs = balVal.data?.attributes || {};
  const balances = (attrs.balances || []) as Array<Record<string, unknown>>;
  let ngnPerUsd: number | null = null;
  if (price.status === "fulfilled") {
    const uc = (price.value as Record<string, { usd?: number; ngn?: number }>)["usd-coin"];
    if (uc?.usd && uc?.ngn) ngnPerUsd = uc.ngn / uc.usd;
  }
  let degraded = false;
  const rows: TokenRow[] = new Array(balances.length);
  let idx = 0;
  async function worker() {
    while (idx < balances.length) {
      const i = idx++; const b = balances[i];
      const paper: number | null = b.value_usd === null || b.value_usd === undefined ? null : Number(b.value_usd);
      const heldAddress = String(b.address || "");
      const isNativeSol = heldAddress === NATIVE_SOL_PSEUDO_MINT;
      const base: TokenRow = {
        address: heldAddress, name: String(b.name || ""), symbol: String(b.symbol || ""),
        balance: String(b.balance ?? ""), decimals: Number(b.decimals || 0),
        priceUsd: b.price_usd != null ? Number(b.price_usd) : null, paperUsd: paper,
        exitUsd: null, haircutPct: null, status: "No pool data", reserveUsd: null, poolName: null,
        note: isNativeSol ? "SOL (native, modelled via WSOL pool)" : null, outlier: false,
      };
      if (paper === null) { base.status = "Unpriceable"; rows[i] = base; continue; }
      if (paper <= 0) { base.status = "No value"; base.exitUsd = 0; base.haircutPct = null; rows[i] = base; continue; }
      const lookup = await poolFor(poolMintFor(heldAddress));
      if (lookup.failed) degraded = true;
      if (!lookup.pool) {
        base.status = lookup.failed ? "Pool data unavailable" : "No pool data";
        rows[i] = base; continue;
      }
      base.reserveUsd = lookup.pool.reserve; base.poolName = lookup.pool.name;
      const exit = constantProductExit(paper, lookup.pool.reserve);
      base.exitUsd = exit;
      base.haircutPct = (1 - exit / paper) * 100;
      base.status = statusFor(paper, exit);
      rows[i] = base;
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, balances.length || 1) }, worker));

  /* Extreme-outlier flag (PVR-015, simple documented rule): a priced row whose paper value is
     more than 10x the sum of all other priced rows is flagged for price sanity. */
  const priced = rows.filter((r) => r.paperUsd != null && r.paperUsd > 0);
  const totalPriced = priced.reduce((s, r) => s + (r.paperUsd || 0), 0);
  const warnings: string[] = [];
  for (const r of priced) {
    const rest = totalPriced - (r.paperUsd || 0);
    if (priced.length > 1 && rest > 0 && (r.paperUsd || 0) > 10 * rest) {
      r.outlier = true;
      warnings.push(`Price sanity flag: the holding "${r.symbol || r.name}" accounts for almost all of this wallet's paper value on a single reported price. Treat that price, and the totals built on it, with caution.`);
    }
  }

  const paperUsd = Number(attrs.total_value_usd || 0);
  let exitUsd = 0, trappedUsd = 0, unpriceableCount = 0, noPoolDataCount = 0, poolUnavailableCount = 0;
  for (const t of rows) {
    if (t.status === "Unpriceable") unpriceableCount++;
    if (t.status === "No pool data") noPoolDataCount++;
    if (t.status === "Pool data unavailable") poolUnavailableCount++;
    if (t.exitUsd != null) exitUsd += t.exitUsd;
    if (t.status === "Dead" && t.paperUsd) trappedUsd += t.paperUsd;
  }
  const pnlAttrs = pnl.status === "fulfilled" ? (pnl.value as { data?: { attributes?: { total_realized_pnl_usd?: unknown; total_unrealized_pnl_usd?: unknown } } }).data?.attributes : null;
  let realized = pnlAttrs?.total_realized_pnl_usd != null ? Number(pnlAttrs.total_realized_pnl_usd) : null;
  let unrealized = pnlAttrs?.total_unrealized_pnl_usd != null ? Number(pnlAttrs.total_unrealized_pnl_usd) : null;
  let pnlNote: string | null = null;
  if (!pnlPlausible(realized, unrealized, paperUsd)) {
    pnlNote = "Profit/loss figures reported by CoinGecko for this wallet were suppressed: they are irreconcilable with the wallet's current value (more than 10x its paper value), so printing them would mislead. Treat any external profit/loss figure for this wallet with caution.";
    realized = null; unrealized = null;
  }
  const knownAddressWarning = knownAddressWarningFor(address);
  if (knownAddressWarning) warnings.unshift(knownAddressWarning);
  const result: CheckResult = {
    address, paperUsd, exitUsd, trappedUsd,
    totalHoldings: Number(attrs.total_holdings ?? balances.length),
    unpriceableCount, noPoolDataCount, poolUnavailableCount,
    realizedPnlUsd: realized, unrealizedPnlUsd: unrealized, pnlNote,
    ngnPerUsd, fetchedAt: new Date().toISOString(), tokens: rows,
    reconciliation: buildReconciliation(paperUsd, rows),
    degraded, warnings, knownAddressWarning,
  };
  cacheSet(address, result);
  return result;
}

export async function runCheck(address: string): Promise<CheckResult> {
  const cached = cacheGet(address);
  if (cached) return cached;
  const neg = negCache.get(address);
  if (neg) {
    if (Date.now() - neg.at < NEG_TTL_MS) throw new CheckError(neg.code, "Wallet data is temporarily unavailable.");
    negCache.delete(address);
  }
  const existing = inflight.get(address);
  if (existing) return existing;
  const p = doCheck(address).catch((e: unknown) => {
    const code = e instanceof CheckError ? e.code : "UPSTREAM_ERROR";
    negCache.set(address, { at: Date.now(), code });
    throw e instanceof CheckError ? e : new CheckError("UPSTREAM_ERROR", "Wallet data is temporarily unavailable.");
  }).finally(() => { inflight.delete(address); });
  inflight.set(address, p);
  return p;
}

export function validSolanaAddress(a: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a.trim());
}

/* Per-IP rate-limit state (PVR-004): 20 checks / 10 min / IP. In-memory, per instance. */
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10 * 60_000;
const ipHits = new Map<string, number[]>();
export function rateLimited(ip: string, now = Date.now()): boolean {
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_LIMIT) { ipHits.set(ip, hits); return true; }
  hits.push(now); ipHits.set(ip, hits);
  if (ipHits.size > 5000) ipHits.clear();
  return false;
}
export const RATE_LIMIT_BUDGET = { limit: RATE_LIMIT, windowMs: RATE_WINDOW_MS };
