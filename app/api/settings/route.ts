import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonBody, ok, withErrorHandling } from "@/src/lib/api";
import { isValidGstin } from "@/src/lib/gstin";
import { isIndianState } from "@/src/lib/indian-states";
import { connectDB } from "@/src/lib/db";
import { withActor } from "@/src/lib/audit";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { getSettings, upsertSettings } from "@/src/lib/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  factoryName: z.string().min(2).optional(),
  ownerName: z.string().min(2).optional(),
  homeState: z.string().refine(isIndianState, "Select a valid Indian state or union territory").optional(),
  factoryGstin: z.string().refine((value) => value === "" || isValidGstin(value), "Invalid GSTIN").optional(),
  lowStockThresholdPct: z.number().min(0).max(100).optional(),
}).passthrough();

export async function GET() {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("settings.read");
    return ok(await getSettings());
  });
}

export async function PUT(request: NextRequest) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("settings.update");
    const values = schema.parse(await jsonBody(request));
    return ok(await withActor(actor.id, () => upsertSettings(values)));
  });
}
