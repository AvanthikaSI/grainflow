import { NextRequest } from "next/server";
import { AppError, ok, withErrorHandling } from "@/src/lib/api";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { parseReportRange } from "@/src/lib/report-dates";
import { isReportKey } from "@/src/lib/reports";
import { getReportPayload } from "@/src/services/reports.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: { report: string } }) {
  return withErrorHandling(async () => {
    await requireApiAccess("reports.read");
    if (!isReportKey(params.report)) throw new AppError(404, "Unknown report");
    const range = parseReportRange(request.nextUrl.searchParams);
    return ok(await getReportPayload(params.report, range));
  });
}
