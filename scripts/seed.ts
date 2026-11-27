import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import { withActor } from "../src/lib/audit";
import {
  paisaFromRateSubPaisa,
  RATE_SUB_PAISA_SCALE,
  rateSubPaisaFromPurchaseRate,
  valuePaisaFromSubPaisaRate,
} from "../src/lib/costing";
import { connectDB } from "../src/lib/db";
import { postStockMovement, rebuildStockBalances } from "../src/lib/ledger";
import { hashPassword } from "../src/lib/password";
import { getConversionFactor } from "../src/lib/units";
import { BOM, Customer, InventoryItem, Product, Setting, Supplier, User } from "../src/models";
import { loadSeedData, type SeedData } from "./lib/seed-data";

loadEnvConfig(process.cwd());

function openingRatesForItem(item: SeedData["inventoryItems"][number]) {
  const rateSubPaisa = item.openingRatePaisa !== undefined
    ? rateSubPaisaFromPurchaseRate(
      item.openingRatePaisa,
      getConversionFactor(item.openingRateUnit ?? item.baseUnit, {
        baseUnit: item.baseUnit,
        cartonSize: item.unitsPerCarton,
      }),
    )
    : (item.openingRatePaisaPerBaseUnit ?? 0) * RATE_SUB_PAISA_SCALE;
  return {
    rateSubPaisa,
    ratePaisa: paisaFromRateSubPaisa(rateSubPaisa),
    totalValuePaisa: valuePaisaFromSubPaisaRate(item.openingQtyBase, rateSubPaisa),
  };
}

function required<T>(map: Map<string, T>, key: string, label: string): T {
  const value = map.get(key);
  if (!value) throw new Error(`Seed data is missing ${label}: ${key}`);
  return value;
}

async function clearApplicationCollections() {
  const names = mongoose.modelNames();
  for (const name of names) {
    await mongoose.model(name).deleteMany({});
  }
  return names.length;
}

async function main() {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error("Refusing to seed a production database without --force");
  }
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");

  const data = await loadSeedData();
  const password = process.env.SEED_PASSWORD?.trim() || data.defaultPassword;
  await connectDB();

  const cleared = await clearApplicationCollections();

  await Setting.insertMany([
    { key: "factoryName", value: data.factory.name },
    { key: "ownerName", value: data.factory.ownerName },
    { key: "homeState", value: data.factory.homeState },
    { key: "factoryGstin", value: data.factory.factoryGstin ?? "" },
    ...(data.factory.lowStockThresholdPct === undefined
      ? []
      : [{ key: "lowStockThresholdPct", value: data.factory.lowStockThresholdPct }]),
  ]);

  const supplierIds = new Map<string, string>();
  for (const supplier of data.suppliers) {
    const created = await Supplier.create({
      name: supplier.name,
      state: supplier.state,
      contact: supplier.contact,
      gstin: supplier.gstin ?? null,
      isActive: true,
    });
    supplierIds.set(supplier.key, created._id.toString());
  }

  const customerIds = new Map<string, string>();
  for (const customer of data.customers) {
    const created = await Customer.create({
      name: customer.name,
      type: customer.type,
      state: customer.state,
      address: customer.address,
      phone: customer.phone,
      gstin: customer.gstin ?? null,
      isActive: true,
    });
    customerIds.set(customer.key, created._id.toString());
  }

  const itemIds = new Map<string, string>();
  for (const item of data.inventoryItems) {
    const rates = openingRatesForItem(item);
    const created = await InventoryItem.create({
      name: item.name,
      category: item.category,
      baseUnit: item.baseUnit,
      unitsPerCarton: item.unitsPerCarton,
      reorderLevel: item.reorderLevel ?? 0,
      weightedAverageCostPaisa: rates.ratePaisa,
      weightedAverageCostSubPaisa: rates.rateSubPaisa,
      isActive: true,
    });
    itemIds.set(item.key, created._id.toString());
  }

  const productIds = new Map<string, string>();
  for (const product of data.products) {
    const created = await Product.create({
      name: product.name,
      sku: product.sku,
      packSize: product.packSize,
      cartonSize: product.cartonSize,
      hsnCode: product.hsnCode,
      gstRate: product.gstRate,
      sellingPricePaisa: product.sellingPricePaisa,
      isActive: true,
    });
    productIds.set(product.key, created._id.toString());
  }

  const userIds = new Map<string, string>();
  const passwordHash = await hashPassword(password);
  for (const user of data.users) {
    const assignedCustomers = (user.assignedCustomerKeys ?? []).map((key) => required(customerIds, key, "customer"));
    const created = await User.create({
      name: user.name,
      email: user.email,
      passwordHash,
      role: user.role,
      territory: user.territory,
      assignedCustomers,
      isActive: true,
    });
    userIds.set(user.key, created._id.toString());
  }

  const bomProductId = required(productIds, data.bom.productKey, "BOM product");
  await BOM.create({
    productId: bomProductId,
    batchExpectedOutputQty: data.bom.batchExpectedOutputQty,
    tolerancePct: data.bom.tolerancePct,
    version: data.bom.version,
    effectiveFrom: data.bom.effectiveFrom,
    lines: data.bom.lines.map((line) => ({
      itemId: required(itemIds, line.itemKey, "BOM item"),
      itemName: data.inventoryItems.find((item) => item.key === line.itemKey)?.name,
      qtyPerBatch: line.qtyPerBatch,
      unit: line.unit,
    })),
    isActive: true,
  });

  const admin = data.users.find((user) => user.role === "admin");
  if (!admin) throw new Error("Seed data must contain an admin user");
  const actorId = required(userIds, admin.key, "admin user");

  await withActor(actorId, async () => {
    for (const item of data.inventoryItems) {
      const rates = openingRatesForItem(item);
      await postStockMovement({
        itemId: required(itemIds, item.key, "inventory item"),
        itemKind: item.category,
        direction: "in",
        qtyBase: item.openingQtyBase,
        ratePaisaPerBaseUnit: rates.ratePaisa,
        rateSubPaisaPerBaseUnit: rates.rateSubPaisa,
        totalValuePaisa: rates.totalValuePaisa,
        sourceType: "opening_balance",
        sourceId: required(itemIds, item.key, "inventory item"),
        lineKey: `seed:opening:${item.key}`,
        createdBy: actorId,
      });
    }
    for (const product of data.products) {
      await postStockMovement({
        itemId: required(productIds, product.key, "product"),
        itemKind: "finished_good",
        direction: "in",
        qtyBase: product.openingQtyBase,
        ratePaisaPerBaseUnit: product.openingRatePaisaPerBaseUnit,
        sourceType: "opening_balance",
        sourceId: required(productIds, product.key, "product"),
        lineKey: `seed:opening:${product.key}`,
        createdBy: actorId,
      });
    }
  });

  await rebuildStockBalances();

  console.log(`Seed complete. Cleared ${cleared} application collections and loaded ${data.users.length} users.`);
  console.log(`Factory: ${data.factory.name} · home state ${data.factory.homeState}`);
  console.log(`Test password: ${password}`);
  for (const user of data.users) {
    console.log(`  ${user.role.padEnd(10)} ${user.email}${user.territory ? ` · ${user.territory}` : ""}`);
  }
  console.log("Run `npm run benchmark` to execute the Section 5 walkthrough against this seed.");
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
