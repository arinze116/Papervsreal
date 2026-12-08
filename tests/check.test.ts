import { test } from "node:test";
import assert from "node:assert/strict";
import {
  constantProductExit, statusFor, selectPool, poolMintFor, validSolanaAddress,
  buildReconciliation, pnlPlausible, knownAddressWarningFor, cacheGet, cacheSet, cacheSize,
  NATIVE_SOL_PSEUDO_MINT, WSOL_MINT, USDC_MINT, type TokenRow,
} from "../src/lib/check";

test("constant-product: zero paper exits zero", () => {
  assert.equal(constantProductExit(0, 1_000_000), 0);
});
test("constant-product: tiny position in deep pool loses ~0", () => {
  const exit = constantProductExit(100, 100_000_000);
  assert.ok(exit > 99.99 && exit <= 100, `exit ${exit}`);
});
test("constant-product: CLAUDIA-like hand-verified case", () => {
  // CLAUDIA live: paper 619889.71, pool CLAUDIA/SOL reserve implied by exit 194847.95.
  // Hand check with reserve R: exit = (R/2 * V)/((R/2)+V). For R = 559,839 (selection-time reserve):
  const exit = constantProductExit(619_889.71, 559_839);
  const expected = (559_839 / 2 * 619_889.71) / (559_839 / 2 + 619_889.71);
  assert.ok(Math.abs(exit - expected) < 1e-9);
  const haircut = (1 - exit / 619_889.71) * 100;
  assert.ok(haircut > 65 && haircut < 72, `haircut ${haircut}`);
});
test("constant-product: position equal to half reserve exits at 50% haircut", () => {
  // V = R/2 => exit = (R/2 * R/2)/(R/2 + R/2) = R/4 = V/2
  assert.equal(constantProductExit(500, 1000), 250);
});

function pool(base: string, quote: string, reserve: number, name = "P") {
  return {
    attributes: { reserve_in_usd: reserve, name },
    relationships: {
      base_token: { data: { id: `solana_${base}` } },
      quote_token: { data: { id: `solana_${quote}` } },
    },
  };
}
const TOKEN = "TokenMint1111111111111111111111111111111111";
test("pool selection: deepest suitable tier-1 pool wins", () => {
  const pools = [pool(TOKEN, WSOL_MINT, 100, "small"), pool(TOKEN, USDC_MINT, 500, "deep")];
  assert.equal(selectPool(pools, TOKEN)?.name, "deep");
});
test("pool selection: spoof pool with non-settlement counterparty is excluded however large", () => {
  const spoof = pool("FakeMint11111111111111111111111111111111111", USDC_MINT, 2_495_291_502, "STELLAR / USDC");
  // Held token is USDC here: spoof has USDC only as quote vs a fake base -> not suitable.
  assert.equal(selectPool([spoof], USDC_MINT), null);
  const genuine = pool(WSOL_MINT, USDC_MINT, 14_387_868, "SOL / USDC");
  assert.equal(selectPool([spoof, genuine], USDC_MINT)?.name, "SOL / USDC");
});
test("pool selection: tier-2 accepted when held token is quote vs settlement base", () => {
  assert.equal(selectPool([pool(WSOL_MINT, USDC_MINT, 1000)], USDC_MINT)?.reserve, 1000);
});
test("pool selection: zero-reserve pools ignored", () => {
  assert.equal(selectPool([pool(TOKEN, WSOL_MINT, 0)], TOKEN), null);
});
test("PVR-001: native SOL pseudo-mint maps to WSOL for pool selection", () => {
  assert.equal(poolMintFor(NATIVE_SOL_PSEUDO_MINT), WSOL_MINT);
  assert.equal(poolMintFor(USDC_MINT), USDC_MINT);
  const solPool = pool(WSOL_MINT, USDC_MINT, 14_000_000, "SOL / USDC");
  assert.equal(selectPool([solPool], poolMintFor(NATIVE_SOL_PSEUDO_MINT))?.name, "SOL / USDC");
});

test("address validation", () => {
  assert.equal(validSolanaAddress("MriyaNN8TMp6qRWjfr723PK7xgQK7yCt7Kg2v2PQu7X"), true);
  assert.equal(validSolanaAddress(""), false);
  assert.equal(validSolanaAddress("not an address!"), false);
  assert.equal(validSolanaAddress("0OIl".padEnd(34, "1")), false);
  assert.equal(validSolanaAddress("1111"), false);
});

test("status boundaries (PVR-014)", () => {
  const st = (paper: number, exitRatio: number) => statusFor(paper, paper * exitRatio);
  assert.equal(st(100, 1.0), "Liquid");        // 0% haircut
  assert.equal(st(100, 0.99), "Liquid");       // 1%
  assert.equal(st(100, 0.95), "Thin");         // 5% boundary -> Thin
  assert.equal(st(100, 0.60), "Thin");         // 40% boundary -> Thin
  assert.equal(st(100, 0.59), "Severe");       // 41% -> Severe
  assert.equal(st(100, 0.315), "Severe");      // ~68.5% CLAUDIA-like -> Severe
  assert.equal(st(100, 0.005), "Dead");        // exit ratio <1% -> Dead
  assert.equal(statusFor(0, 0), "No value");   // zero paper guarded, no NaN
  assert.equal(statusFor(null, null), "Unpriceable");
  assert.equal(statusFor(100, null), "No pool data");
});

function row(partial: Partial<TokenRow>): TokenRow {
  return {
    address: "x", name: "X", symbol: "X", balance: "0", decimals: 0, priceUsd: 1,
    paperUsd: null, exitUsd: null, haircutPct: null, status: "No pool data",
    reserveUsd: null, poolName: null, note: null, outlier: false, ...partial,
  };
}
test("reconciliation identity is exact by construction (PVR-003)", () => {
  const rows = [
    row({ paperUsd: 100, exitUsd: 90, status: "Liquid" }),
    row({ paperUsd: 200, exitUsd: 2, status: "Dead" }),
    row({ paperUsd: 50, status: "No pool data" }),
    row({ paperUsd: 30, status: "Pool data unavailable" }),
    row({ paperUsd: null, status: "Unpriceable" }),
  ];
  const rec = buildReconciliation(500, rows); // 120 of paper sits beyond returned rows
  const sum = rec.exitUsd + rec.haircutLossUsd + rec.trappedNetUsd + rec.noPoolDataPaperUsd + rec.poolUnavailablePaperUsd + rec.residualUsd;
  assert.equal(sum, 500);
  assert.equal(rec.trappedNetUsd, 198);
  assert.equal(rec.residualUsd, 120);
});

test("PnL plausibility bound (PVR-002)", () => {
  assert.equal(pnlPlausible(100, 200, 225_000), true);
  assert.equal(pnlPlausible(10_678_606, 222_418_434, 225_127), false);
  assert.equal(pnlPlausible(null, null, 100), true);
  assert.equal(pnlPlausible(5, 0, 0), false);
});

test("known non-wallet warnings (PVR-015)", () => {
  assert.ok(knownAddressWarningFor(USDC_MINT)?.includes("token mint"));
  assert.ok(knownAddressWarningFor(NATIVE_SOL_PSEUDO_MINT)?.includes("System Program"));
  assert.equal(knownAddressWarningFor("MriyaNN8TMp6qRWjfr723PK7xgQK7yCt7Kg2v2PQu7X"), null);
});

test("bounded cache evicts beyond cap (PVR-007)", () => {
  for (let i = 0; i < 250; i++) {
    cacheSet(`addr${i}`, { address: `addr${i}` } as never);
  }
  assert.ok(cacheSize() <= 200, `size ${cacheSize()}`);
  assert.equal(cacheGet("addr0"), null); // oldest evicted
  assert.ok(cacheGet("addr249") !== null);
});
