import { CostingWorkspace } from "@/src/components/costing-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";

export const dynamic = "force-dynamic";

export default async function CostingPage() {
  await requirePageAccess("/costing");
  return <CostingWorkspace />;
}
