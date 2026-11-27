import { NextRequest } from "next/server";
import { ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { reverseProductionRun } from "@/src/services/production.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("production-runs.reverse");
    return ok(await withActor(actor.id, () => reverseProductionRun(params.id, actor.id)));
  });
}
