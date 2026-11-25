import { NextRequest } from "next/server";
import { AppError, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getProductionPlan } from "@/src/services/production.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("production-runs.read");
    const productId = new URL(request.url).searchParams.get("productId");
    if (!productId) throw new AppError(400, "productId is required");
    return ok(await getProductionPlan(productId));
  });
}
