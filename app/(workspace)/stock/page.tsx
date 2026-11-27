import { StockWorkspace } from "@/src/components/stock-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { connectDB, isDatabaseConfigured } from "@/src/lib/db";
import { canAccess } from "@/src/lib/rbac";
import { Order } from "@/src/models";

export const dynamic = "force-dynamic";

export default async function StockPage({ searchParams }: {
  searchParams: { itemId?: string; sourceType?: string; sourceId?: string; entryId?: string };
}) {
  const user = await requirePageAccess("/stock");
  const canOpenInvoices = canAccess(user.role, "invoices.read");
  let ownedInvoiceIds: string[] | null = canOpenInvoices ? null : [];

  if (canOpenInvoices && user.role === "salesman") {
    if (isDatabaseConfigured() && user.id) {
      await connectDB();
      const ids = await Order.find({ salesmanId: user.id, invoiceId: { $exists: true, $ne: null } }).distinct("invoiceId");
      ownedInvoiceIds = ids.map((id) => String(id));
    } else {
      ownedInvoiceIds = [];
    }
  }

  return (
    <StockWorkspace
      canReconcile={canAccess(user.role, "stock.reconcile")}
      canOpenPurchases={canAccess(user.role, "purchases.read")}
      canOpenProduction={canAccess(user.role, "production-runs.read")}
      canOpenInvoices={canOpenInvoices}
      ownedInvoiceIds={ownedInvoiceIds}
      initialFilters={{
        itemId: searchParams.itemId,
        sourceType: searchParams.sourceType,
        sourceId: searchParams.sourceId,
        entryId: searchParams.entryId,
      }}
    />
  );
}
