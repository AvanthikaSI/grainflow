import { AppError } from "@/src/lib/apiError";

export type ReportRange = { from?: Date; to?: Date };

export function parseReportDate(value: string | null, endOfDay: boolean): Date | undefined | null {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    const date = endOfDay
      ? new Date(year, month - 1, day, 23, 59, 59, 999)
      : new Date(year, month - 1, day, 0, 0, 0, 0);
    if (
      Number.isNaN(date.getTime())
      || date.getFullYear() !== year
      || date.getMonth() !== month - 1
      || date.getDate() !== day
    ) return null;
    return date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseReportRange(searchParams: URLSearchParams): ReportRange {
  const from = parseReportDate(searchParams.get("from"), false);
  const to = parseReportDate(searchParams.get("to"), true);
  if (from === null) throw new AppError(400, "The from date is invalid");
  if (to === null) throw new AppError(400, "The to date is invalid");
  if (from && to && from > to) throw new AppError(400, "The from date must not be after the to date");
  return { from, to };
}

export function dateFilter(field: string, range: ReportRange) {
  if (!range.from && !range.to) return {};
  return {
    [field]: {
      ...(range.from ? { $gte: range.from } : {}),
      ...(range.to ? { $lte: range.to } : {}),
    },
  };
}

export function formatRangeLabel(range: ReportRange, generatedAt: Date) {
  const format = (value: Date) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(value);
  if (range.from && range.to) return `${format(range.from)} to ${format(range.to)}`;
  if (range.from) return `From ${format(range.from)}`;
  if (range.to) return `Up to ${format(range.to)}`;
  return `All dates up to ${format(generatedAt)}`;
}
