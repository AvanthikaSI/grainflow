import { RoleHome } from "@/src/components/role-home";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await getSessionUser();
  return <RoleHome role="admin" userName={user?.name ?? roleLabels.admin} userId={user?.id ?? ""} />;
}
