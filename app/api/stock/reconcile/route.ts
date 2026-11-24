import { withErrorHandling, ok } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { rebuildStockBalances, verifyStockReconciliation } from "@/src/lib/ledger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("stock.reconcile");
    const itemCount = await rebuildStockBalances();
    return ok({ rebuiltBy: actor.id, rebuiltItems: itemCount, ...(await verifyStockReconciliation()) });
  });
}
