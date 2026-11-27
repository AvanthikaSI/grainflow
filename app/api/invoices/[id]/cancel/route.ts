import { NextRequest } from "next/server";
import { jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { cancelInvoice } from "@/src/services/sales.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("invoices.cancel");
    const body = await jsonBody(request).catch(() => ({})) as { reason?: string };
    return ok(await withActor(actor.id, () => cancelInvoice(params.id, actor.id, body.reason)));
  });
}
