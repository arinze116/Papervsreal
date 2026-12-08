# Demo script — Paper vs Real (≤3 minutes)

Shot-by-shot script for the submission video. Record against the live app at https://papervsreal.vercel.app. All figures below are real, from live checks on 8 Dec 2026 after the remediation release; prices drift between runs, so narrate the numbers you actually see on screen, not these — the relationships (the melt, the Severe haircut, the near-zero SOL haircut) are the story.

**Samples**
- Messy: `BxSyCeHn7v6JUzRrLonRf2QjVv8TQvHTUa8jfD3VqewA`
- Clean: `MriyaNN8TMp6qRWjfr723PK7xgQK7yCt7Kg2v2PQu7X`

| Time | Shot | Narration / action |
|---|---|---|
| 0:00–0:20 | Hook: show a familiar portfolio tracker view of the messy wallet (screenshot or the Paper card zoomed). | "This wallet is 'worth' about $667,000. It isn't. Let me show you what it's actually worth — and prove every number." |
| 0:20–0:50 | Paste the messy address into Paper vs Real, click **Check wallet**. The three cards land: Paper ≈ $667,322 → Modelled exit ≈ $216,972 → Trapped & unpriceable $0 trapped plus 1 unpriceable holding. | "Same wallet, three numbers. Paper: what dashboards say. Exit: what our model says you could actually sell for, at your real position sizes. And the third card counts what's trapped or can't be priced at all." |
| 0:50–1:40 | Scroll to the table. CLAUDIA row: paper ≈ $633,550, modelled exit ≈ $197,508, haircut ≈ 68.8%, status **Severe**, via the CLAUDIA/SOL pool (reserve ≈ $573,942). Show the maths: exit = (R/2 × V) / ((R/2) + V). Then the reconciliation box: paper = exit + price-impact loss + trapped + no-pool paper + residual, summing exactly. Then the unpriceable row (no USD price from CoinGecko — often a lookalike). | "One token is almost the whole wallet, and its pool is shallow. Here's the constant-product maths, with the pool reserve on screen — check it by hand if you like. And here's the accounting: every dollar of paper value is accounted for, to the cent." |
| 1:40–2:15 | Click **Clean wallet**. Cards land ≈ $225,352 → ≈ $222,330 (about 98.7% survives). Zoom the native SOL row: haircut ≈ 0.06%, labelled "SOL (native, modelled via WSOL pool)". Toggle USD → NGN. | "Now a clean wallet — mostly stablecoins and SOL. Almost everything survives, including native SOL at a six-hundredths-of-a-percent haircut. The model isn't rigged to dramatise; it just follows pool depth. And here's the same wallet in naira." |
| 2:15–2:45 | Scroll to the assumptions box. Highlight: deepest *suitable* pool only; settlement-mint rule (pools against lookalike tokens are excluded however large their reported reserves); top-50 holdings; timestamps; status labels are the app's own. | "Method and limits, on every view: one deepest suitable pool per token, no routing, before fees. Pools only count against real settlement assets — SOL, USDC, USDT by mint address — so spoof pools with billions in fake reserves never flatter a number." |
| 2:45–3:00 | Close on the three cards. | "Trackers show you a price. We show you the proceeds. Paper vs Real — data by CoinGecko API, built on Solana." |

**Recording notes**
- Run each sample once before recording so you know the current numbers; the 60-second cache makes the on-camera run fast and consistent.
- Do not restate the figures in this script if the live numbers have drifted — say what is on screen.
- Keep the cursor slow; pause a beat on the CLAUDIA row and on the reconciliation box.
