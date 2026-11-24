import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import { connectDB } from "../src/lib/db";
import { hashPassword } from "../src/lib/password";
import { schemas } from "../src/lib/validation";
import { User } from "../src/models";
import { roleLabels } from "../src/lib/rbac";

loadEnvConfig(process.cwd());

async function main() {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error("Refusing to bootstrap users in production without --force");
  }
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
  const file = process.env.BOOTSTRAP_USERS_JSON;
  if (!file) throw new Error("BOOTSTRAP_USERS_JSON must point to a local JSON file containing user records");

  const contents = await readFile(resolve(process.cwd(), file), "utf8");
  const parsed = JSON.parse(contents) as unknown;
  const users = schemas.users.array().parse(parsed);
  await connectDB();

  let created = 0;
  let updated = 0;
  for (const record of users) {
    const { password, ...profile } = record;
    const passwordHash = await hashPassword(password);
    const existing = await User.findOne({ $or: [{ email: profile.email }, ...(profile.username ? [{ username: profile.username }] : [])] });
    if (existing) {
      existing.set({ ...profile, passwordHash });
      await existing.save();
      updated += 1;
    } else {
      await User.create({ ...profile, passwordHash });
      created += 1;
    }
    console.log(`${roleLabels[profile.role]}: ${profile.email} ${existing ? "updated" : "created"}`);
  }

  console.log(`Bootstrap complete: ${created} created, ${updated} updated`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
