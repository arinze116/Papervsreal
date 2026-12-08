"use client";
import { useCallback, useEffect, useState } from "react";

const CLEAN = "MriyaNN8TMp6qRWjfr723PK7xgQK7yCt7Kg2v2PQu7X";
const MESSY = "BxSyCeHn7v6JUzRrLonRf2QjVv8TQvHTUa8jfD3VqewA";
const ASSUMPTIONS = "Exit values are modelled estimates: constant-product price impact against each token's deepest suitable CoinGecko pool only; no routing across pools; before fees and slippage beyond the model; pool data timestamped; balances cover the top 50 holdings by value; status labels are Paper vs Real's own computations, not CoinGecko fields. Pool selection: a pool only counts if the token on the other side is a canonical settlement asset — SOL, USDC or USDT, identified by mint address, never by name or ticker. Pools against lookalike tokens that merely borrow a famous name are excluded, however large their reported reserves, because an exit through them is not a real exit.";

type Row = any; type Result = any;
function fmt(n: number | null | undefined, cur: string, rate: number | null) {
  if (n === null || n === undefined) return "—";
  if (cur === "NGN") { if (!rate) return "—"; return "₦" + (n * rate).toLocaleString("en-NG", { maximumFractionDigits: 0 }); }
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n < 1 && n > 0 ? 4 : 2 });
}
export default function Home() {
  const [addr, setAddr] = useState(""); const [data, setData] = useState<Result>(null);
  const [err, setErr] = useState(""); const [loading, setLoading] = useState(false); const [cur, setCur] = useState("USD");
  const run = useCallback(async (w: string) => {
    setErr(""); setLoading(true); setData(null);
    try {
      const r = await fetch(`/api/check?w=${encodeURIComponent(w)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Check failed");
      setData(j);
      const u = new URL(window.location.href); u.searchParams.set("w", w); window.history.replaceState({}, "", u);
    } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  }, []);
  useEffect(() => { const w = new URLSearchParams(window.location.search).get("w"); if (w) { setAddr(w); run(w); } }, [run]);
  const rate = data?.ngnPerUsd ?? null;
  return (<div>
    <section className="hero">
      <h1>What is this wallet <span className="grad">actually</span> worth?</h1>
      <p className="sub">Paste any Solana wallet address. No wallet connect, no signing. Paper vs Real models what you could exit for, token by token, against each token&apos;s deepest pool, and shows what is trapped.</p>
      <form className="check-form" onSubmit={(e) => { e.preventDefault(); run(addr.trim()); }}>
        <input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="Paste a Solana wallet address" aria-label="Solana wallet address" spellCheck={false} />
        <button type="submit" disabled={loading}>{loading ? "Checking…" : "Check wallet"}</button>
      </form>
      <div className="samples">
        <span>Try a sample:</span>
        <button onClick={() => { setAddr(CLEAN); run(CLEAN); }}>Clean wallet</button>
        <button onClick={() => { setAddr(MESSY); run(MESSY); }}>Messy wallet</button>
      </div>
      {err && <div className="error" role="alert">{err}</div>}
      {loading && <div className="loading">Fetching holdings and modelling exits against deepest pools… this can take a few seconds for wallets with many tokens.</div>}
    </section>

    {data && (<section className="results">
      <div className="toggle" role="group" aria-label="Currency">
        <button className={cur === "USD" ? "on" : ""} onClick={() => setCur("USD")}>USD</button>
        <button className={cur === "NGN" ? "on" : ""} onClick={() => setCur("NGN")}>NGN</button>
        {rate && <span className="rate">Rate: ₦{rate.toLocaleString("en-NG", { maximumFractionDigits: 2 })} per $1 (from CoinGecko USDC price)</span>}
      </div>
      <div className="cards">
        <div className="card"><span>Paper value</span><strong>{fmt(data.paperUsd, cur, rate)}</strong><small>What dashboards say it is worth</small></div>
        <div className="card accent"><span>Modelled exit value</span><strong>{fmt(data.exitUsd, cur, rate)}</strong><small>What the model says you could exit for</small></div>
        <div className="card danger"><span>Trapped value</span><strong>{fmt(data.trappedUsd, cur, rate)}</strong><small>Paper value in Dead holdings (exit ≈ 0)</small></div>
      </div>
      <p className="pnl">PnL (CoinGecko): realized {fmt(data.realizedPnlUsd, cur, rate)} · unrealized {fmt(data.unrealizedPnlUsd, cur, rate)} · {data.totalHoldings} holdings · pool data fetched {new Date(data.fetchedAt).toLocaleString()}</p>
      {data.unpriceableCount > 0 && <div className="notice">{data.unpriceableCount} unpriceable holding{data.unpriceableCount > 1 ? "s" : ""}: CoinGecko returns no USD price for these (often lookalike or dead tokens). No USD value is possible for them, and that is the point: they add nothing you can exit for. Their token balances are shown in the table below.</div>}
      {data.noPoolDataCount > 0 && <div className="notice">{data.noPoolDataCount} holding{data.noPoolDataCount > 1 ? "s" : ""} marked &quot;No pool data&quot;: excluded from the modelled exit total rather than guessed.</div>}
      <div className="table-wrap"><table>
        <thead><tr><th>Token</th><th>Balance</th><th>Paper</th><th>Modelled exit</th><th>Haircut</th><th>Status</th></tr></thead>
        <tbody>{data.tokens.map((t: Row) => (<tr key={t.address}>
          <td><strong>{t.symbol || t.name}</strong><small className="dim">{t.name}</small></td>
          <td className="num">{Number(t.balance) / Math.pow(10, t.decimals) > 0 ? (Number(t.balance) / Math.pow(10, t.decimals)).toLocaleString("en-US", { maximumFractionDigits: 4 }) : t.balance}</td>
          <td className="num">{fmt(t.paperUsd, cur, rate)}</td>
          <td className="num">{t.status === "No pool data" ? "—" : fmt(t.exitUsd, cur, rate)}</td>
          <td className="num">{t.haircutPct === null ? "—" : t.haircutPct.toFixed(1) + "%"}</td>
          <td><span className={`chip ${t.status.replace(/ /g, "-").toLowerCase()}`}>{t.status}</span></td>
        </tr>))}</tbody>
      </table></div>
      <p className="share">Share this report: copy the page URL (it carries <code>?w=</code> plus the wallet address) or print this page for a clean report layout.</p>
    </section>)}
    <aside className="assumptions"><h2>Assumptions, on every view</h2><p>{ASSUMPTIONS}</p><p><strong>Data by CoinGecko API</strong></p></aside>
  </div>);
}
