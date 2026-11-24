import fs from "node:fs";
import path from "node:path";
import { connectDB } from "@/src/lib/db";
import { rebuildStockBalances, verifyStockReconciliation } from "@/src/lib/ledger";

const envPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  const contents = fs.readFileSync(envPath, "utf8");
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
  }
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not configured");
  await connectDB();
  const itemCount = await rebuildStockBalances();
  const reconciliation = await verifyStockReconciliation();
  console.log(JSON.stringify({ rebuiltItems: itemCount, ...reconciliation }, null, 2));
  if (reconciliation.mismatches.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
