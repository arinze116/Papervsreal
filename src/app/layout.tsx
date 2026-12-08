import type { Metadata } from "next";
import Link from "next/link";
import { Inter } from "next/font/google";
import "./globals.css";
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
export const metadata: Metadata = {
  title: "Paper vs Real: Solana Wallet Reality Check",
  description: "Paste any Solana wallet address. See its paper value, its modelled exit value, and what is trapped, in USD and NGN. No wallet connect, no signing.",
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}><body>
      <header className="site-header"><div className="site-header-inner">
        <Link href="/" className="logo">paper<span className="grad"> vs </span>real</Link>
        <span className="header-note">Solana Wallet Reality Check</span>
      </div></header>
      <main className="container wide">{children}</main>
      <footer className="site-footer"><div className="site-footer-inner">
        <p>Paper vs Real models exit values only. It never connects a wallet, never asks for a signature, and never moves funds.</p>
        <div className="footer-meta"><span><strong>Data by CoinGecko API</strong></span><span>Built for Long Tail: CoinGecko API x Superteam, Trading &amp; Financial Markets track</span><span>Solana</span></div>
      </div></footer>
    </body></html>
  );
}
