import { redirect } from "next/navigation";
import { ReportsWorkspace } from "@/src/components/reports-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { canAccess } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const user = await requirePageAccess("/accountant");
  if (!canAccess(user.role, "reports.read")) redirect("/forbidden");
  return <ReportsWorkspace reportKey="sales" />;
}
