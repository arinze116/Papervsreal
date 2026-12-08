import { NextRequest, NextResponse } from "next/server";
import { runCheck, validSolanaAddress } from "@/lib/check";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const w = (req.nextUrl.searchParams.get("w") || "").trim();
  if (!validSolanaAddress(w)) return NextResponse.json({ error: "Invalid Solana wallet address. Paste a base58 address, 32 to 44 characters." }, { status: 400 });
  try { return NextResponse.json(await runCheck(w)); }
  catch (e: any) { return NextResponse.json({ error: e?.message || "Check failed" }, { status: 502 }); }
}
