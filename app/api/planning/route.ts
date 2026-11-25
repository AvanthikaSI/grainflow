import { ok, withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getPlanningSnapshot } from "@/src/services/planning.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("planning.read");
    return ok(await getPlanningSnapshot());
  });
}
