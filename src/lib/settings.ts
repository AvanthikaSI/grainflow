import { connectDB } from "@/src/lib/db";
import { Setting } from "@/src/models";

export type FactorySettings = {
  factoryName?: string;
  ownerName?: string;
  homeState?: string;
  factoryGstin?: string;
  lowStockThresholdPct?: number;
};

export async function getSettings(): Promise<FactorySettings> {
  await connectDB();
  const rows = await Setting.find().lean();
  return rows.reduce<FactorySettings>((settings, row) => {
    return { ...settings, [row.key]: row.value };
  }, {});
}

export async function upsertSettings(values: Record<string, unknown>) {
  await connectDB();
  const writes = Object.entries(values).map(([key, value]) => Setting.findOneAndUpdate(
    { key },
    { $set: { value } },
    { upsert: true, returnDocument: "after", runValidators: true },
  ));
  await Promise.all(writes);
  return getSettings();
}

export async function getSetting(key: keyof FactorySettings) {
  const settings = await getSettings();
  return settings[key];
}
