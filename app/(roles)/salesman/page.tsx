import { RoleHome } from "@/src/components/role-home";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function SalesmanPage() {
  const user = await getSessionUser();
  return <RoleHome role="salesman" userName={user?.name ?? roleLabels.salesman} userId={user?.id ?? ""} />;
}
