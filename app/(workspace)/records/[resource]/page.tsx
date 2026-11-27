import { redirect } from "next/navigation";
import { AuditWorkspace } from "@/src/components/audit-workspace";
import { ProductionWorkspace } from "@/src/components/production-workspace";
import { ResourceWorkspace } from "@/src/components/resource-workspace";
import { SalesWorkspace } from "@/src/components/sales-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { resourceConfigs, resourceOrder } from "@/src/lib/resource-config";
import { actionPermission, canAccess } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function RecordsPage({ params, searchParams }: { params: { resource: string }; searchParams: { record?: string } }) {
  const config = resourceConfigs[params.resource];
  if (!config) {
    return <main className="page-wrap"><div className="setup-banner"><strong>Unknown workspace</strong><p>This record type is not configured.</p></div></main>;
  }

  const user = await requirePageAccess(`/records/${params.resource}`);
  if (!canAccess(user.role, `${params.resource}.read`)) redirect("/forbidden");

  if (params.resource === "audit-logs") {
    return <AuditWorkspace focusId={searchParams.record} />;
  }

  if (params.resource === "production-runs") {
    return (
      <ProductionWorkspace
        canCreate={canAccess(user.role, "production-runs.create")}
        canReverse={canAccess(user.role, "production-runs.reverse")}
        focusId={searchParams.record}
      />
    );
  }

  if (params.resource === "orders" || params.resource === "invoices" || params.resource === "visits") {
    return (
      <SalesWorkspace
        initialTab={params.resource === "orders" ? "orders" : params.resource === "invoices" ? "invoices" : "visits"}
        focusId={searchParams.record}
        canCreateOrder={canAccess(user.role, "orders.create")}
        canCreateVisit={canAccess(user.role, "visits.create")}
        canApprove={canAccess(user.role, "orders.approve")}
        canReject={canAccess(user.role, "orders.reject")}
        canDispatch={canAccess(user.role, "dispatches.create")}
        canRecordPayment={canAccess(user.role, "payments.create")}
        canCancelInvoice={canAccess(user.role, "invoices.cancel")}
        canGenerateEInvoice={canAccess(user.role, "invoices.einvoice")}
      />
    );
  }

  const allowedActions = (config.actions ?? [])
    .filter((action) => {
      const permission = actionPermission(params.resource, action.label);
      return permission ? canAccess(user.role, permission) : false;
    })
    .map((action) => action.label);

  const accessibleResources = resourceOrder.filter((name) => canAccess(user.role, `${name}.read`));

  return (
    <ResourceWorkspace
      resource={params.resource}
      canCreate={!config.readOnly && canAccess(user.role, `${params.resource}.create`)}
      canEdit={!config.readOnly && canAccess(user.role, `${params.resource}.update`)}
      canDelete={canAccess(user.role, `${params.resource}.delete`)}
      allowedActions={allowedActions}
      accessibleResources={accessibleResources}
      focusId={searchParams.record}
    />
  );
}
