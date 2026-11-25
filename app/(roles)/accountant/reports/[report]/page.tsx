import { notFound, redirect } from "next/navigation";
import { ReportsWorkspace } from "@/src/components/reports-workspace";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { canAccess } from "@/src/lib/rbac";
import { isReportKey } from "@/src/lib/reports";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: { report: string } }) {
  const user = await requirePageAccess("/accountant");
  if (!canAccess(user.role, "reports.read")) redirect("/forbidden");
  if (!isReportKey(params.report)) notFound();
  return <ReportsWorkspace reportKey={params.report} />;
}
