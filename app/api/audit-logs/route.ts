import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { AppError, ok, withErrorHandling } from "@/src/lib/api";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { connectDB } from "@/src/lib/db";
import { dateFilter, parseReportRange } from "@/src/lib/report-dates";
import { AuditLog } from "@/src/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const actions = new Set(["create", "update", "cancel"]);

export async function GET(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("audit-logs.read");

    const url = new URL(request.url);
    const filter: Record<string, unknown> = {};
    const collectionName = url.searchParams.get("collectionName");
    const documentId = url.searchParams.get("documentId");
    const userId = url.searchParams.get("userId");
    const action = url.searchParams.get("action");
    const range = parseReportRange(url.searchParams);

    if (collectionName) filter.collectionName = collectionName;
    if (documentId) {
      if (!Types.ObjectId.isValid(documentId)) throw new AppError(400, "Invalid documentId");
      filter.documentId = new Types.ObjectId(documentId);
    }
    if (userId) {
      if (!Types.ObjectId.isValid(userId)) throw new AppError(400, "Invalid userId");
      filter.userId = new Types.ObjectId(userId);
    }
    if (action) {
      if (!actions.has(action)) throw new AppError(400, "Invalid audit action");
      filter.action = action;
    }
    Object.assign(filter, dateFilter("at", range));

    const requestedLimit = Number(url.searchParams.get("limit") ?? 25);
    const requestedPage = Number(url.searchParams.get("page") ?? 1);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.floor(requestedLimit), 1), 100) : 25;
    const page = Number.isFinite(requestedPage) ? Math.max(Math.floor(requestedPage), 1) : 1;
    const [rows, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ at: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("userId", "name email role")
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    return ok({
      data: rows,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  });
}
