const BASE = "https://pro-api.coingecko.com/api/v3";
export type Status = "Liquid" | "Thin" | "Dead" | "Unpriceable" | "No pool data";
export interface TokenRow {
  address: string; name: string; symbol: string; balance: string; decimals: number;
  priceUsd: number | null; paperUsd: number | null; exitUsd: number | null;
  haircutPct: number | null; status: Status; reserveUsd: number | null; poolName: string | null;
}
export interface CheckResult {
  address: string; paperUsd: number; exitUsd: number; trappedUsd: number;
  totalHoldings: number; unpriceableCount: number; noPoolDataCount: number;
  realizedPnlUsd: number | null; unrealizedPnlUsd: number | null;
  ngnPerUsd: number | null; fetchedAt: string; tokens: TokenRow[];
}
const cache = new Map<string, { at: number; data: CheckResult }>();
async function cg(path: string) {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY not configured");
  const r = await fetch(BASE + path, { headers: { "x-cg-pro-api-key": key, accept: "application/json" } });
  if (!r.ok) throw new Error(`CoinGecko ${r.status} on ${path.split("?")[0]}`);
  return r.json();
}
/*
 * Pool-selection rule (approved refinement, 8 Dec 2026) — general, no mint allowlist for held tokens.
 *
 * Why: CoinGecko's top_pools for major tokens are polluted by lookalike pools. E.g. for the USDC
 * mint, every top pool was a spoofed pair ("STELLAR / USDC", "MONERO / USDC", "GRAM / USDC") in
 * which USDC is only the quote token against a fake base token that merely borrows a famous name,
 * with reported reserves in the billions. Modelling an exit through such a pool is not defensible.
 *
 * Rule: a pool is SUITABLE only if the counterparty token — identified by mint address, never by
 * name or symbol (lookalikes share both) — is a canonical settlement asset:
 *   WSOL So11111111111111111111111111111111111111112, USDC EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v,
 *   USDT Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB.
 * Preference order within suitable pools:
 *   Tier 1: the held token is the BASE token and the quote is a settlement asset (the normal
 *           long-tail case, e.g. TOKEN / SOL).
 *   Tier 2: the held token is the QUOTE token and the base is a settlement asset (e.g. SOL / USDC
 *           when modelling USDC) — the other side is still a genuine settlement asset.
 * Pools whose counterparty is any other mint are excluded, however large their reported reserve.
 * Within a tier, the deepest pool (max reserve_in_usd) wins.
 * Search order: the token's top_pools first; if none is suitable, the token's full pools listing
 * (pages 1–2) is searched before giving up with "No pool data".
 */
const SETTLEMENT_MINTS = new Set([
  "So11111111111111111111111111111111111111112", // WSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);
function poolMintId(x: any): string | null {
  const id = x?.data?.id;
  return typeof id === "string" ? id.replace(/^solana_/, "") : null;
}
function selectPool(pools: any[], mint: string): { reserve: number; name: string } | null {
  let tier1: any = null, tier2: any = null;
  for (const p of pools) {
    const res = Number(p.attributes?.reserve_in_usd || 0);
    if (!(res > 0)) continue;
    const base = poolMintId(p.relationships?.base_token);
    const quote = poolMintId(p.relationships?.quote_token);
    let tier = 0;
    if (base === mint && quote && SETTLEMENT_MINTS.has(quote)) tier = 1;
    else if (quote === mint && base && SETTLEMENT_MINTS.has(base)) tier = 2;
    if (!tier) continue;
    const cand = { reserve: res, name: p.attributes?.name || null };
    if (tier === 1 && (!tier1 || res > tier1.reserve)) tier1 = cand;
    if (tier === 2 && (!tier2 || res > tier2.reserve)) tier2 = cand;
  }
  return tier1 || tier2;
}
async function poolFor(mint: string): Promise<{ reserve: number; name: string } | null> {
  try {
    const j: any = await cg(`/onchain/networks/solana/tokens/${mint}?include=top_pools`);
    const topPools: any[] = (j.included || []).filter((x: any) => x.type === "pool");
    const fromTop = selectPool(topPools, mint);
    if (fromTop) return fromTop;
    // Broader search: the token's full pools listing, first two pages.
    for (let page = 1; page <= 2; page++) {
      const lj: any = await cg(`/onchain/networks/solana/tokens/${mint}/pools?page=${page}`);
      const listed: any[] = lj.data || [];
      if (!listed.length) break;
      const found = selectPool(listed, mint);
      if (found) return found;
    }
    return null;
  } catch { return null; }
}
export async function runCheck(address: string): Promise<CheckResult> {
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  const [bal, pnl, price] = await Promise.allSettled([
    cg(`/onchain/wallets/${address}/balances?networks=solana`),
    cg(`/onchain/wallets/${address}/pnl?networks=solana`),
    cg(`/simple/price?ids=solana,usd-coin&vs_currencies=usd,ngn`),
  ]);
  if (bal.status === "rejected") throw bal.reason;
  const attrs = (bal.value as any).data?.attributes || {};
  const balances: any[] = attrs.balances || [];
  let ngnPerUsd: number | null = null;
  if (price.status === "fulfilled") {
    const uc: any = (price.value as any)["usd-coin"];
    if (uc?.usd && uc?.ngn) ngnPerUsd = uc.ngn / uc.usd;
  }
  // parallel pool fetches, concurrency 8
  const rows: TokenRow[] = new Array(balances.length);
  let idx = 0;
  async function worker() {
    while (idx < balances.length) {
      const i = idx++; const b = balances[i];
      const paper: number | null = b.value_usd === null || b.value_usd === undefined ? null : Number(b.value_usd);
      const base: TokenRow = { address: b.address, name: b.name || "", symbol: b.symbol || "", balance: String(b.balance ?? ""), decimals: Number(b.decimals || 0), priceUsd: b.price_usd != null ? Number(b.price_usd) : null, paperUsd: paper, exitUsd: null, haircutPct: null, status: "No pool data", reserveUsd: null, poolName: null };
      if (paper === null) { base.status = "Unpriceable"; rows[i] = base; continue; }
      const pool = await poolFor(b.address);
      if (!pool) { rows[i] = base; continue; }
      base.reserveUsd = pool.reserve; base.poolName = pool.name;
      const half = pool.reserve / 2;
      if (pool.reserve <= 0 || half + paper <= 0) { base.exitUsd = 0; base.haircutPct = 100; base.status = "Dead"; rows[i] = base; continue; }
      const exit = half * paper / (half + paper);
      const haircut = paper > 0 ? (1 - exit / paper) * 100 : 0;
      base.exitUsd = exit; base.haircutPct = haircut;
      base.status = exit / paper < 0.01 ? "Dead" : haircut < 5 ? "Liquid" : haircut <= 40 ? "Thin" : "Thin";
      // Per spec: Thin is 5-40%; above 40% still Thin label family unless Dead by exit ratio. Keep Thin for >40 non-dead.
      rows[i] = base;
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, balances.length || 1) }, worker));
  const paperUsd = Number(attrs.total_value_usd || 0);
  let exitUsd = 0, trappedUsd = 0, unpriceableCount = 0, noPoolDataCount = 0;
  for (const t of rows) {
    if (t.status === "Unpriceable") unpriceableCount++;
    if (t.status === "No pool data") noPoolDataCount++;
    if (t.exitUsd != null) exitUsd += t.exitUsd;
    if (t.status === "Dead" && t.paperUsd) trappedUsd += t.paperUsd;
  }
  const pnlAttrs = pnl.status === "fulfilled" ? (pnl.value as any).data?.attributes : null;
  const result: CheckResult = {
    address, paperUsd, exitUsd, trappedUsd,
    totalHoldings: Number(attrs.total_holdings ?? balances.length),
    unpriceableCount, noPoolDataCount,
    realizedPnlUsd: pnlAttrs?.total_realized_pnl_usd != null ? Number(pnlAttrs.total_realized_pnl_usd) : null,
    unrealizedPnlUsd: pnlAttrs?.total_unrealized_pnl_usd != null ? Number(pnlAttrs.total_unrealized_pnl_usd) : null,
    ngnPerUsd, fetchedAt: new Date().toISOString(), tokens: rows,
  };
  cache.set(address, { at: Date.now(), data: result });
  return result;
}
export function validSolanaAddress(a: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a.trim());
}
