import { NextRequest, NextResponse } from "next/server";
import { AppError, withErrorHandling } from "@/src/lib/api";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { parseReportRange } from "@/src/lib/report-dates";
import { exportToCsv, exportToExcel, exportToPdf, reportFilename } from "@/src/lib/report-export";
import { getCostingReportPayload } from "@/src/services/costing.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const formats = ["csv", "xlsx", "pdf"] as const;
type Format = (typeof formats)[number];

export async function GET(request: NextRequest) {
  return withErrorHandling(async () => {
    await requireApiAccess("costing.read");
    const format = (request.nextUrl.searchParams.get("format") ?? "csv") as Format;
    if (!formats.includes(format)) throw new AppError(400, "Export format must be csv, xlsx or pdf");
    const range = parseReportRange(request.nextUrl.searchParams);
    const productId = request.nextUrl.searchParams.get("productId") || undefined;
    const report = await getCostingReportPayload({ ...range, productId });
    const filename = reportFilename(report, format);

    if (format === "csv") {
      return new NextResponse(exportToCsv(report), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const body = format === "xlsx" ? await exportToExcel(report) : await exportToPdf(report);
    return new NextResponse(body as BodyInit, {
      headers: {
        "Content-Type": format === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  });
}
