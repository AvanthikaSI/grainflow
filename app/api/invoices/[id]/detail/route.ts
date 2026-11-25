import { NextRequest } from "next/server";
import { ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getInvoiceDetail } from "@/src/services/sales.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("invoices.read");
    return ok(await getInvoiceDetail(params.id, actor));
  });
}
