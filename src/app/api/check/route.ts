import { NextRequest, NextResponse } from "next/server";
import { runCheck, validSolanaAddress, CheckError, rateLimited } from "@/lib/check";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function jsonError(code: string, message: string, status: number) {
  return NextResponse.json({ error: message, code }, { status, headers: NO_STORE });
}

export async function GET(req: NextRequest) {
  const w = (req.nextUrl.searchParams.get("w") || "").trim();
  if (!validSolanaAddress(w)) {
    return jsonError("INVALID_ADDRESS", "Invalid Solana wallet address. Paste a base58 address, 32 to 44 characters.", 400);
  }
  const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
  if (rateLimited(ip)) {
    return jsonError("RATE_LIMITED", "Too many checks from this connection. Please wait a few minutes and try again.", 429);
  }
  try {
    const data = await runCheck(w);
    return NextResponse.json(data, { headers: NO_STORE });
  } catch (e) {
    if (e instanceof CheckError && e.code === "CONFIG_ERROR") {
      console.error("check failed: data service not configured");
      return jsonError("CONFIG_ERROR", "The data service is temporarily unavailable. Please try again later.", 500);
    }
    console.error("check failed: upstream error", e instanceof Error ? e.message : e);
    return jsonError("UPSTREAM_ERROR", "Wallet data is temporarily unavailable. Please try again shortly.", 502);
  }
}
