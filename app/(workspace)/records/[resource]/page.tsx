import { redirect } from "next/navigation";
import { ResourceWorkspace } from "@/src/components/resource-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { resourceConfigs } from "@/src/lib/resource-config";
import { actionPermission, canAccess } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function RecordsPage({ params }: { params: { resource: string } }) {
  const config = resourceConfigs[params.resource];
  if (!config) {
    return <main className="page-wrap"><div className="setup-banner"><strong>Unknown workspace</strong><p>This record type is not configured.</p></div></main>;
  }

  const user = await requirePageAccess(`/records/${params.resource}`);
  if (!canAccess(user.role, `${params.resource}.read`)) redirect("/forbidden");

  const allowedActions = (config.actions ?? [])
    .filter((action) => {
      const permission = actionPermission(params.resource, action.label);
      return permission ? canAccess(user.role, permission) : false;
    })
    .map((action) => action.label);

  return (
    <ResourceWorkspace
      resource={params.resource}
      canCreate={!config.readOnly && canAccess(user.role, `${params.resource}.create`)}
      canDelete={canAccess(user.role, `${params.resource}.delete`)}
      allowedActions={allowedActions}
    />
  );
}
