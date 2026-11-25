import { NextRequest } from "next/server";
import { ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getProductionRunDetail } from "@/src/services/production.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("production-runs.read");
    return ok(await getProductionRunDetail(params.id));
  });
}
