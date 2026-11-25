import { PlanningWorkspace } from "@/src/components/planning-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";

export const dynamic = "force-dynamic";

export default async function PlanningPage() {
  await requirePageAccess("/planning");
  return <PlanningWorkspace />;
}
