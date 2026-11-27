import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { isValidGstin } from "../../src/lib/gstin";
import { isIndianState } from "../../src/lib/indian-states";
import { roles } from "../../src/lib/rbac";
import { unitOptions } from "../../src/lib/units";

const key = z.string().min(1);
const nonNegativeInt = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();
const baseUnit = z.enum(["g", "ml", "piece", "packet"]);
const unit = z.enum(unitOptions);
const state = z.string().refine(isIndianState, "Invalid Indian state");
const gstin = z
  .string()
  .nullable()
  .optional()
  .refine((value) => value == null || value === "" || isValidGstin(value), "Invalid GSTIN");

const userSchema = z.object({
  key,
  name: z.string().min(2),
  email: z.string().email().toLowerCase(),
  role: z.enum(roles),
  territory: z.string().min(2).optional(),
  assignedCustomerKeys: z.array(key).optional(),
});

const customerSchema = z.object({
  key,
  name: z.string().min(2),
  type: z.enum(["retailer", "distributor"]),
  state,
  address: z.string().optional(),
  phone: z.string().optional(),
  gstin,
});

const supplierSchema = z.object({
  key,
  name: z.string().min(2),
  state,
  contact: z.string().optional(),
  gstin,
});

const inventoryItemSchema = z.object({
  key,
  name: z.string().min(2),
  category: z.enum(["raw_material", "packaging", "finished_good"]),
  baseUnit,
  unitsPerCarton: positiveInt.optional(),
  reorderLevel: nonNegativeInt.optional(),
  openingQtyBase: nonNegativeInt,
  openingRatePaisa: nonNegativeInt.optional(),
  openingRateUnit: unit.optional(),
  openingRatePaisaPerBaseUnit: nonNegativeInt.optional(),
}).refine(
  (item) => item.openingRatePaisa !== undefined || item.openingRatePaisaPerBaseUnit !== undefined,
  "Each inventory item requires openingRatePaisa or openingRatePaisaPerBaseUnit",
);

const productSchema = z.object({
  key,
  name: z.string().min(2),
  sku: z.string().min(1),
  packSize: z.object({
    value: z.number().positive(),
    unit: z.enum(["g", "kg", "ml", "L"]),
  }),
  cartonSize: positiveInt,
  hsnCode: z.string().min(1),
  gstRate: z.number().min(0).max(100),
  sellingPricePaisa: nonNegativeInt,
  openingQtyBase: nonNegativeInt,
  openingRatePaisaPerBaseUnit: nonNegativeInt,
});

const bomLineSchema = z.object({
  itemKey: key,
  qtyPerBatch: z.number().positive(),
  unit,
});

const expectedInvoiceSchema = z.object({
  approve: z.boolean(),
  dispatch: z.boolean().optional(),
  shortageBaseQty: nonNegativeInt.optional(),
  taxableValuePaisa: nonNegativeInt.optional(),
  cgstPaisa: nonNegativeInt.optional(),
  sgstPaisa: nonNegativeInt.optional(),
  igstPaisa: nonNegativeInt.optional(),
  totalPaisa: nonNegativeInt.optional(),
});

const balanceSchema = z.union([
  z.object({ itemKey: key, closingBaseQty: nonNegativeInt }).strict(),
  z.object({ productKey: key, closingBaseQty: nonNegativeInt }).strict(),
]);

const seedDataSchema = z.object({
  factory: z.object({
    name: z.string().min(2),
    ownerName: z.string().min(2),
    homeState: state,
    factoryGstin: gstin,
    lowStockThresholdPct: z.number().min(0).max(100).optional(),
  }),
  defaultPassword: z.string().min(8),
  users: z.array(userSchema).min(1),
  suppliers: z.array(supplierSchema).min(1),
  customers: z.array(customerSchema).min(1),
  inventoryItems: z.array(inventoryItemSchema).min(1),
  products: z.array(productSchema).min(1),
  bom: z.object({
    productKey: key,
    batchExpectedOutputQty: positiveInt,
    tolerancePct: z.number().min(0).max(100),
    version: positiveInt,
    effectiveFrom: z.coerce.date(),
    lines: z.array(bomLineSchema).min(1),
  }),
  benchmark: z.object({
    purchase: z.object({
      supplierKey: key,
      invoiceRefNumber: z.string().optional(),
      lines: z.array(z.object({
        itemKey: key,
        qty: z.number().positive(),
        unit,
        ratePaisa: nonNegativeInt,
      })).min(1),
    }),
    production: z.object({
      productKey: key,
      issuedLines: z.array(z.object({
        itemKey: key,
        qty: z.number().positive(),
        unit,
      })).min(1),
      actualOutputQty: positiveInt,
      wastage: z.record(z.string(), z.number().nonnegative()).optional(),
    }),
    orders: z.array(z.object({
      key,
      customerKey: key,
      userKey: key,
      qty: positiveInt,
      expected: expectedInvoiceSchema,
    })).min(1),
    payment: z.object({
      orderKey: key,
      amountPaisa: positiveInt,
      method: z.enum(["cash", "upi", "bank_transfer", "cheque"]),
      reference: z.string().optional(),
      expectedOutstandingPaisa: nonNegativeInt,
    }),
    overheads: z.array(z.object({
      type: z.enum(["labour", "power", "gas", "other"]),
      amountPaisa: nonNegativeInt,
    })).min(1),
    expected: z.object({
      finishedGoodsAfterRun: nonNegativeInt,
      finishedGoodsAfterDispatch: nonNegativeInt,
      yieldVariancePct: z.number(),
      oilVariancePct: z.number(),
      pouchVariancePct: z.number(),
      materialCostPaisa: nonNegativeInt,
      totalCostPaisa: nonNegativeInt,
      costPerPacketPaisa: nonNegativeInt,
      marginPaisa: z.number(),
      salesReport: z.object({
        invoices: nonNegativeInt,
        taxableValuePaisa: nonNegativeInt,
        taxPaisa: nonNegativeInt,
        totalPaisa: nonNegativeInt,
      }),
      purchaseReportValuePaisa: nonNegativeInt,
      collectionsPaisa: nonNegativeInt,
      outstandingPaisa: nonNegativeInt,
      balances: z.array(balanceSchema).min(1),
    }),
  }),
});

export type SeedData = z.infer<typeof seedDataSchema>;

export async function loadSeedData(file = process.env.SEED_DATA_FILE?.trim() || "scripts/data/benchmark.json"): Promise<SeedData> {
  const contents = await readFile(resolve(process.cwd(), file), "utf8");
  return seedDataSchema.parse(JSON.parse(contents));
}
