import { NextRequest } from "next/server";
import { ok, withErrorHandling } from "@/src/lib/api";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { parseReportRange } from "@/src/lib/report-dates";
import { getCostingReport } from "@/src/services/costing.service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withErrorHandling(async () => {
    await requireApiAccess("costing.read");
    const range = parseReportRange(request.nextUrl.searchParams);
    const productId = request.nextUrl.searchParams.get("productId") || undefined;
    return ok(await getCostingReport({ ...range, productId }));
  });
}
