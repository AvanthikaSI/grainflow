import { OwnerDashboard } from "@/src/components/owner-dashboard";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function OwnerPage() {
  const user = await getSessionUser();
  return <OwnerDashboard userName={user?.name ?? roleLabels.owner} />;
}
