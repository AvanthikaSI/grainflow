import { NextRequest } from "next/server";
import { AppError, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getStockSummary } from "@/src/lib/ledger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("stock.read");
    const url = new URL(request.url);
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const from = fromParam ? new Date(fromParam) : undefined;
    const to = toParam ? new Date(toParam) : undefined;
    if (from && Number.isNaN(from.getTime())) throw new AppError(400, "Invalid from date");
    if (to && Number.isNaN(to.getTime())) throw new AppError(400, "Invalid to date");
    return ok(await getStockSummary({ from, to }));
  });
}
