import { withErrorHandling } from "@/src/lib/api";
import { AppError } from "@/src/lib/apiError";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { connectDB } from "@/src/lib/db";
import { buildTallyExport } from "@/src/lib/tally";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseDate(value: string | null, fallback: Date, endOfDay = false) {
  if (!value) return fallback;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}`);
  if (Number.isNaN(date.getTime())) throw new AppError(400, `Invalid date: ${value}`);
  return date;
}

export async function GET(request: Request) {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("tally.export");
    const url = new URL(request.url);
    const now = new Date();
    const defaultFrom = new Date(now.getFullYear(), now.getMonth(), 1);
    const from = parseDate(url.searchParams.get("from"), defaultFrom);
    const to = parseDate(url.searchParams.get("to"), now, true);
    if (from > to) throw new AppError(400, "The from date must not be after the to date");

    const xml = await buildTallyExport(from, to);
    return new Response(xml, {
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "content-disposition": `attachment; filename="grainflow-tally-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.xml"`,
      },
    });
  });
}
