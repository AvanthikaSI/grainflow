import { RoleHome } from "@/src/components/role-home";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function ProductionPage() {
  const user = await getSessionUser();
  return <RoleHome role="production" userName={user?.name ?? roleLabels.production} userId={user?.id ?? ""} />;
}
