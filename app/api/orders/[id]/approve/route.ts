import { NextRequest } from "next/server";
import { jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { approveOrderSchema } from "@/src/lib/validation";
import { approveOrder } from "@/src/services/sales.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("orders.approve");
    const body = approveOrderSchema.parse(await jsonBody(request).catch(() => ({})));
    body.createdBy = actor.id;
    return ok(await withActor(actor.id, () => approveOrder(params.id, actor.id, body)));
  });
}
