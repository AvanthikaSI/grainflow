import { ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getDashboardSnapshot } from "@/src/services/dashboard.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withErrorHandling(async () => {
    await connectDB();
    const user = await requireApiAccess("dashboard.read");
    return ok(await getDashboardSnapshot(user));
  });
}
