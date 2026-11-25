import { redirect } from "next/navigation";
import { requirePageAccess } from "@/src/lib/auth-guards";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  await requirePageAccess("/accountant");
  redirect("/accountant/reports/sales");
}
