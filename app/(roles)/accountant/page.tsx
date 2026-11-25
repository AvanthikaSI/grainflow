import { RoleHome } from "@/src/components/role-home";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function AccountantPage() {
  const user = await getSessionUser();
  return <RoleHome role="accountant" userName={user?.name ?? roleLabels.accountant} userId={user?.id ?? ""} />;
}
