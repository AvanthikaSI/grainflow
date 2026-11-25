import { notFound, redirect } from "next/navigation";
import { ResourceWorkspace } from "@/src/components/resource-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { resourceConfigs } from "@/src/lib/resource-config";
import { canAccess } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

const masterResources = new Set(["products", "customers", "suppliers", "inventory-items", "bom", "price-list"]);

export default async function AdminMasterResourcePage({ params, searchParams }: { params: { resource: string }; searchParams: { record?: string } }) {
  if (!masterResources.has(params.resource)) notFound();
  const config = resourceConfigs[params.resource];
  if (!config) notFound();

  const user = await requirePageAccess("/admin/masters");
  if (!canAccess(user.role, `${params.resource}.read`)) redirect("/forbidden");

  return (
    <ResourceWorkspace
      resource={params.resource}
      canCreate={!config.readOnly && canAccess(user.role, `${params.resource}.create`)}
      canEdit={!config.readOnly && canAccess(user.role, `${params.resource}.update`)}
      canDelete={canAccess(user.role, `${params.resource}.delete`)}
      allowedActions={[]}
      workspaceBase="/admin/masters"
      focusId={searchParams.record}
    />
  );
}
