import { connectDB } from "@/src/lib/db";
import { ok, fail } from "@/src/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try { await connectDB(); return ok({ service: "grainflow-api", database: "connected", timestamp: new Date().toISOString() }); } catch (error) { return fail(error); }
}
