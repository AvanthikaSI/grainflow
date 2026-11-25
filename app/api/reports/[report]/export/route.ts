import { NextRequest, NextResponse } from "next/server";
import { AppError, withErrorHandling } from "@/src/lib/api";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { parseReportRange } from "@/src/lib/report-dates";
import { exportToCsv, exportToExcel, exportToPdf, reportFilename } from "@/src/lib/report-export";
import { isReportKey } from "@/src/lib/reports";
import { getReportPayload } from "@/src/services/reports.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const formats = ["csv", "xlsx", "pdf"] as const;
type Format = (typeof formats)[number];

export async function GET(request: NextRequest, { params }: { params: { report: string } }) {
  return withErrorHandling(async () => {
    await requireApiAccess("reports.export");
    if (!isReportKey(params.report)) throw new AppError(404, "Unknown report");
    const format = (request.nextUrl.searchParams.get("format") ?? "csv") as Format;
    if (!formats.includes(format)) throw new AppError(400, "Export format must be csv, xlsx or pdf");
    const range = parseReportRange(request.nextUrl.searchParams);
    const report = await getReportPayload(params.report, range);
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
