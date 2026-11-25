import { StockWorkspace } from "@/src/components/stock-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { canAccess } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function StockPage({ searchParams }: {
  searchParams: { itemId?: string; sourceType?: string; sourceId?: string; entryId?: string };
}) {
  const user = await requirePageAccess("/stock");
  return (
    <StockWorkspace
      canReconcile={canAccess(user.role, "stock.reconcile")}
      initialFilters={{
        itemId: searchParams.itemId,
        sourceType: searchParams.sourceType,
        sourceId: searchParams.sourceId,
        entryId: searchParams.entryId,
      }}
    />
  );
}
