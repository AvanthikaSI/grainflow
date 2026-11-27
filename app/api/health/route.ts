import { connectDB } from "@/src/lib/db";
import { ok, fail } from "@/src/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Intentionally public liveness probe: no tenant or role data is exposed here.
export async function GET() {
  try { await connectDB(); return ok({ service: "grainflow-api", database: "connected", timestamp: new Date().toISOString() }); } catch (error) { return fail(error); }
}
