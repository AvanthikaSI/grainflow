import { ok, withErrorHandling } from "@/src/lib/api";
import { withActor } from "@/src/lib/audit";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { generateEInvoice } from "@/src/services/einvoice.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("invoices.einvoice");
    return ok(await withActor(actor.id, () => generateEInvoice(params.id, actor.id)));
  });
}
