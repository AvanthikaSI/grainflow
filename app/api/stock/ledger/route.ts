import { NextRequest } from "next/server";
import { ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getClosingBalance, getLedger } from "@/src/lib/ledger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("stock.read");
    const url = new URL(request.url);
    const itemId = url.searchParams.get("itemId") ?? undefined;
    const sourceType = url.searchParams.get("sourceType") ?? undefined;
    const sourceId = url.searchParams.get("sourceId") ?? undefined;
    const entryId = url.searchParams.get("entryId") ?? undefined;
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const from = fromParam ? new Date(fromParam) : undefined;
    const to = toParam ? new Date(toParam) : undefined;
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? 100);

    const [ledger, balance] = await Promise.all([
      getLedger({ itemId, sourceType, sourceId, entryId, from, to, page, limit }),
      itemId ? getClosingBalance(itemId, to) : Promise.resolve(null),
    ]);
    return ok({ data: ledger.rows, pagination: { page: ledger.page, limit: ledger.limit, total: ledger.total, pages: ledger.pages }, balance });
  });
}
