import { RoleHome } from "@/src/components/role-home";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function ProductionPage() {
  const user = await getSessionUser();
  const role = user?.role ?? "production";
  return <RoleHome role={role} userName={user?.name ?? roleLabels[role]} userId={user?.id ?? ""} />;
}
