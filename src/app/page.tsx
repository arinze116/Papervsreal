"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CheckResult, TokenRow } from "@/lib/check";

const CLEAN = "MriyaNN8TMp6qRWjfr723PK7xgQK7yCt7Kg2v2PQu7X";
const MESSY = "BxSyCeHn7v6JUzRrLonRf2QjVv8TQvHTUa8jfD3VqewA";
const ASSUMPTIONS = "Exit values are modelled estimates: constant-product price impact against each token's deepest suitable CoinGecko pool only; no routing across pools; before fees and slippage beyond the model; pool data timestamped; balances cover the top 50 holdings by value; status labels are Paper vs Real's own computations, not CoinGecko fields. Pool selection: a pool only counts if the token on the other side is a canonical settlement asset — SOL, USDC or USDT, identified by mint address, never by name or ticker. Pools against lookalike tokens that merely borrow a famous name are excluded, however large their reported reserves, because an exit through them is not a real exit. Privacy note: running a check sends the checked wallet address to CoinGecko, whose API returns the data shown here; Paper vs Real itself stores nothing beyond a short-lived in-memory cache.";

function fmt(n: number | null | undefined, cur: string, rate: number | null) {
  if (n === null || n === undefined) return "—";
  if (Math.abs(n) < 0.005) n = 0; // avoid "$-0" for rounding residuals
  if (cur === "NGN") { if (!rate) return "—"; return "₦" + (n * rate).toLocaleString("en-NG", { maximumFractionDigits: 0 }); }
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n < 1 && n > 0 ? 4 : 2 });
}

export default function Home() {
  const [addr, setAddr] = useState("");
  const [data, setData] = useState<CheckResult | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [cur, setCur] = useState("USD");
  const [announcement, setAnnouncement] = useState("");
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);

  const run = useCallback(async (w: string) => {
    setErr(""); setLoading(true); setData(null);
    setAnnouncement("Checking wallet. Fetching holdings and modelling exits against each token's deepest suitable pool.");
    try {
      const r = await fetch(`/api/check?w=${encodeURIComponent(w)}`);
      const j: CheckResult & { error?: string } = await r.json();
      if (!r.ok) throw new Error(j.error || "Check failed");
      setData(j);
      setAnnouncement(`Check complete. Paper value ${fmt(j.paperUsd, "USD", null)}, modelled exit value ${fmt(j.exitUsd, "USD", null)}, trapped value ${fmt(j.trappedUsd, "USD", null)}, ${j.unpriceableCount} unpriceable holdings.`);
      const u = new URL(window.location.href); u.searchParams.set("w", w); window.history.replaceState({}, "", u);
      requestAnimationFrame(() => { resultsHeadingRef.current?.focus(); });
    } catch (e) { setErr(e instanceof Error ? e.message : "Check failed"); setAnnouncement("The check failed."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { const w = new URLSearchParams(window.location.search).get("w"); if (w) { setAddr(w); run(w); } }, [run]);
  const rate = data?.ngnPerUsd ?? null;
  const rec = data?.reconciliation;

  return (<div>
    <div className="sr-only" role="status" aria-live="polite">{announcement}</div>
    <section className="hero">
      <h1>What is this wallet <span className="grad">actually</span> worth?</h1>
      <p className="sub">Paste any Solana wallet address. No wallet connect, no signing. Paper vs Real models what you could exit for, token by token, against each token&apos;s deepest suitable pool, and shows what is trapped.</p>
      <form className="check-form" onSubmit={(e) => { e.preventDefault(); run(addr.trim()); }}>
        <label htmlFor="wallet-address" className="field-label">Solana wallet address</label>
        <div className="check-row">
          <input id="wallet-address" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Paste a Solana wallet address" spellCheck={false} />
          <button type="submit" disabled={loading}>{loading ? "Checking…" : "Check wallet"}</button>
        </div>
      </form>
      <div className="samples">
        <span>Try a sample:</span>
        <button onClick={() => { setAddr(CLEAN); run(CLEAN); }}>Clean wallet</button>
        <button onClick={() => { setAddr(MESSY); run(MESSY); }}>Messy wallet</button>
      </div>
      {err && <div className="error" role="alert">{err}</div>}
      {loading && <div className="loading">Fetching holdings and modelling exits against deepest suitable pools… this can take a few seconds for wallets with many tokens.</div>}
    </section>

    {data && (<section className="results" aria-labelledby="results-heading">
      <h2 id="results-heading" ref={resultsHeadingRef} tabIndex={-1} className="results-heading">Results</h2>
      <div className="toggle" role="group" aria-label="Currency">
        <button aria-pressed={cur === "USD"} className={cur === "USD" ? "on" : ""} onClick={() => setCur("USD")}>USD</button>
        <button aria-pressed={cur === "NGN"} className={cur === "NGN" ? "on" : ""} onClick={() => setCur("NGN")}>NGN</button>
        {rate && <span className="rate">Rate: ₦{rate.toLocaleString("en-NG", { maximumFractionDigits: 2 })} per $1 (from CoinGecko USDC price)</span>}
      </div>
      <div className="cards">
        <div className="card"><span>Paper value</span><strong>{fmt(data.paperUsd, cur, rate)}</strong><small>What dashboards say it is worth</small></div>
        <div className="card accent"><span>Modelled exit value</span><strong>{fmt(data.exitUsd, cur, rate)}</strong><small>What the model says you could exit for</small></div>
        <div className="card danger"><span>Trapped &amp; unpriceable</span><strong>{fmt(data.trappedUsd, cur, rate)}</strong><small>Paper value in Dead holdings (modelled exit under 1% of paper), plus {data.unpriceableCount} unpriceable holding{data.unpriceableCount === 1 ? "" : "s"} with no USD value at all</small></div>
      </div>

      {data.warnings.map((w) => (<div className="notice warn" key={w}>{w}</div>))}
      {data.degraded && <div className="notice warn">Some pool data could not be fetched this time (marked &quot;Pool data unavailable&quot;). Those holdings are excluded from the modelled exit rather than guessed. Please retry for a complete result.</div>}

      {rec && (<div className="reconciliation">
        <h3>How the paper value reconciles</h3>
        <p>Paper {fmt(rec.paperUsd, cur, rate)} = modelled exit {fmt(rec.exitUsd, cur, rate)} + price-impact loss on modelled holdings {fmt(rec.haircutLossUsd, cur, rate)} + trapped in Dead holdings, net of their small modelled exit {fmt(rec.trappedNetUsd, cur, rate)} + paper in holdings with no suitable pool {fmt(rec.noPoolDataPaperUsd, cur, rate)} + paper in holdings whose pool data was unavailable {fmt(rec.poolUnavailablePaperUsd, cur, rate)} + residual {fmt(rec.residualUsd, cur, rate)} (holdings beyond the top {data.tokens.length} returned, and rounding). Separately, {data.unpriceableCount} unpriceable holding{data.unpriceableCount === 1 ? "" : "s"} carry no USD value, so they add nothing to any of these figures.</p>
      </div>)}

      {data.totalHoldings > data.tokens.length && <p className="scope-note">Showing the top {data.tokens.length} of {data.totalHoldings} holdings — {data.tokens.length} of {data.totalHoldings} holdings modelled (CoinGecko returns the top 50 holdings by value).</p>}

      {data.pnlNote ? (<p className="pnl">{data.pnlNote}</p>) : (data.realizedPnlUsd !== null || data.unrealizedPnlUsd !== null) ? (
        <p className="pnl">Profit and loss reported by CoinGecko for this wallet: profit/loss already realised from past sales {fmt(data.realizedPnlUsd, cur, rate)} · profit/loss not yet realised on holdings still in the wallet {fmt(data.unrealizedPnlUsd, cur, rate)} · {data.totalHoldings} holdings · pool data fetched {new Date(data.fetchedAt).toLocaleString()}</p>
      ) : (<p className="pnl">{data.totalHoldings} holdings · pool data fetched {new Date(data.fetchedAt).toLocaleString()}</p>)}

      {data.unpriceableCount > 0 && <div className="notice">{data.unpriceableCount} unpriceable holding{data.unpriceableCount > 1 ? "s" : ""}: CoinGecko returns no USD price for these (often lookalike or dead tokens). No USD value is possible for them, and that is the point: they add nothing you can exit for. Their token balances are shown in the table below.</div>}
      {data.noPoolDataCount > 0 && <div className="notice">{data.noPoolDataCount} holding{data.noPoolDataCount > 1 ? "s" : ""} marked &quot;No pool data&quot;: no suitable pool was found, so they are excluded from the modelled exit total rather than guessed.</div>}
      {data.poolUnavailableCount > 0 && <div className="notice">{data.poolUnavailableCount} holding{data.poolUnavailableCount > 1 ? "s" : ""} marked &quot;Pool data unavailable&quot;: pool data could not be fetched this time. Retry for a complete result.</div>}

      <div className="table-wrap"><table>
        <caption>Per-token paper value, modelled exit value, haircut and status</caption>
        <thead><tr><th scope="col">Token</th><th scope="col">Balance</th><th scope="col">Paper</th><th scope="col">Modelled exit</th><th scope="col">Haircut</th><th scope="col">Status</th></tr></thead>
        <tbody>{data.tokens.map((t: TokenRow) => (<tr key={t.address + t.symbol}>
          <td><strong>{t.symbol || t.name}</strong><small className="dim">{t.name}</small>{t.note && <small className="dim">{t.note}</small>}{t.outlier && <small className="dim">Price sanity flag: see the warning above.</small>}</td>
          <td className="num">{Number(t.balance) / Math.pow(10, t.decimals) > 0 ? (Number(t.balance) / Math.pow(10, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 }) : t.balance}</td>
          <td className="num">{fmt(t.paperUsd, cur, rate)}</td>
          <td className="num">{t.exitUsd === null ? "—" : fmt(t.exitUsd, cur, rate)}</td>
          <td className="num">{t.haircutPct === null ? "—" : t.haircutPct.toFixed(1) + "%"}</td>
          <td><span className={`chip ${t.status.replace(/ /g, "-").toLowerCase()}`}>{t.status}</span></td>
        </tr>))}</tbody>
      </table></div>
      <p className="share">Share this report: copy the page URL (it carries <code>?w=</code> plus the wallet address — anyone with the link can see which wallet was checked, and running a check discloses that address to CoinGecko) or print this page for a clean report layout.</p>
    </section>)}
    <aside className="assumptions"><h2>Assumptions, on every view</h2><p>{ASSUMPTIONS}</p><p><strong>Data by CoinGecko API</strong></p></aside>
  </div>);
}
