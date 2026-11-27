import { z } from "zod";
import { isValidGstin, normalizeGstin } from "@/src/lib/gstin";
import { isIndianState } from "@/src/lib/indian-states";

const id = z.string().regex(/^[a-f\d]{24}$/i, "Invalid MongoDB id");
const paisa = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();
const unit = z.enum(["g", "kg", "ml", "L", "piece", "packet", "carton"]);
const baseUnit = z.enum(["g", "ml", "piece", "packet"]);
const indianState = z.string().refine(isIndianState, "Select a valid Indian state or union territory");
const gstinInput = z.preprocess(
  (value) => normalizeGstin(value),
  z.string().refine(isValidGstin, "Invalid GSTIN").nullable(),
).optional();

const productSchema = z.object({
  name: z.string().min(2),
  sku: z.string().min(1).optional(),
  packSize: z.object({ value: z.number().positive(), unit: z.enum(["g", "kg", "ml", "L"]) }),
  baseUnit: z.enum(["packet"]).optional(),
  cartonSize: positiveInt,
  hsnCode: z.string().min(1),
  gstRate: z.number().min(0).max(100),
  sellingPricePaisa: paisa,
  isActive: z.boolean().optional(),
});

const customerSchema = z.object({
  name: z.string().min(2),
  type: z.enum(["retailer", "distributor"]),
  gstin: gstinInput,
  state: indianState,
  address: z.string().optional(),
  phone: z.string().optional(),
  creditLimitPaisa: paisa.optional(),
  priceListId: id.nullable().optional(),
  isActive: z.boolean().optional(),
});

const supplierSchema = z.object({
  name: z.string().min(2),
  gstin: gstinInput,
  state: indianState,
  contact: z.string().optional(),
  isActive: z.boolean().optional(),
});

const inventoryItemSchema = z.object({
  name: z.string().min(2),
  category: z.enum(["raw_material", "packaging", "finished_good"]),
  baseUnit,
  unitsPerCarton: positiveInt.optional(),
  reorderLevel: z.number().nonnegative().optional(),
  isActive: z.boolean().optional(),
});

const bomSchema = z.object({
  productId: id,
  batchExpectedOutputQty: positiveInt,
  lines: z.array(z.object({
    itemId: id,
    qtyPerBatch: z.number().positive(),
    unit,
  })).min(1),
  tolerancePct: z.number().min(0).max(100).optional(),
  version: positiveInt,
  effectiveFrom: z.coerce.date(),
  isActive: z.boolean().optional(),
});

const batchNumber = z.string().trim().min(1).max(80).optional();
const expiryDate = z.coerce.date().optional();

const purchaseSchema = z.object({
  supplierId: id,
  lines: z.array(z.object({
    itemId: id,
    qty: z.number().positive(),
    unit,
    ratePaisa: paisa,
    batchNumber,
    expiryDate,
  })).min(1),
  invoiceRefNumber: z.string().optional(),
  purchaseDate: z.coerce.date(),
  status: z.enum(["draft", "posted"]).optional(),
  createdBy: id.optional(),
});

const productionRunSchema = z.object({
  productId: id,
  runDate: z.coerce.date(),
  issuedLines: z.array(z.object({
    itemId: id,
    qty: z.number().positive(),
    unit,
  })).min(1),
  actualOutputQty: positiveInt,
  outputBatchNumber: batchNumber,
  outputExpiryDate: expiryDate,
  wastage: z.record(z.string().min(1), z.number().nonnegative()).optional(),
  overheads: z.array(z.object({
    type: z.enum(["labour", "power", "gas", "other"]),
    amountPaisa: paisa,
  })).optional(),
  status: z.enum(["draft", "posted"]).optional(),
  createdBy: id.optional(),
});

const orderSchema = z.object({
  customerId: id,
  salesmanId: id,
  lines: z.array(z.object({
    productId: id,
    qty: positiveInt,
    unitPricePaisa: paisa.optional(),
  })).min(1),
  requestedAt: z.coerce.date().optional(),
  clientRequestId: z.string().trim().min(8).max(120).regex(/^[a-zA-Z0-9._:-]+$/, "Invalid client request id").optional(),
  captureSource: z.enum(["online", "offline_sync"]).optional(),
  createdBy: id.optional(),
});

const visitSchema = z.object({
  customerId: id,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().optional(),
  capturedAt: z.coerce.date().optional(),
  source: z.enum(["gps", "manual"]).optional(),
  notes: z.string().max(500).optional(),
});

const invoiceSchema = z.object({
  orderId: id,
  invoiceNumber: z.string().min(1),
  customerId: id,
  lines: z.array(z.object({
    productId: id,
    qty: positiveInt,
    hsnCode: z.string(),
    taxableValuePaisa: paisa,
    gstRate: z.number().min(0),
    cgstPaisa: paisa,
    sgstPaisa: paisa,
    igstPaisa: paisa,
  })).min(1),
  placeOfSupplyState: indianState,
  taxableValuePaisa: paisa,
  taxPaisa: paisa,
  totalPaisa: paisa,
  invoiceDate: z.coerce.date().optional(),
});

const dispatchSchema = z.object({
  invoiceId: id,
  lines: z.array(z.object({ productId: id, qty: positiveInt })).min(1).optional(),
  createdBy: id.optional(),
});

const paymentSchema = z.object({
  invoiceId: id,
  customerId: id,
  amountPaisa: positiveInt,
  method: z.enum(["cash", "upi", "bank_transfer", "cheque"]),
  paidAt: z.coerce.date().optional(),
  reference: z.string().optional(),
  createdBy: id.optional(),
});

const overheadSchema = z.object({
  type: z.enum(["labour", "power", "gas", "other"]),
  amountPaisa: paisa,
  period: z.string().optional(),
  productionRunId: id.optional(),
  createdBy: id.optional(),
});

const priceListSchema = z.object({
  customerId: id.nullable().optional(),
  productId: id,
  pricePaisa: paisa,
  effectiveFrom: z.coerce.date().optional(),
});

const settingsSchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
});

const userSchema = z.object({
  name: z.string().min(2),
  email: z.string().email().toLowerCase(),
  username: z.string().min(2).toLowerCase().optional(),
  password: z.string().min(8),
  role: z.enum(["salesman", "admin", "production", "accountant", "owner"]),
  territory: z.string().optional(),
  assignedCustomers: z.array(id).optional(),
  isActive: z.boolean().optional(),
});

export const schemas = {
  users: userSchema,
  products: productSchema,
  customers: customerSchema,
  suppliers: supplierSchema,
  "inventory-items": inventoryItemSchema,
  bom: bomSchema,
  purchases: purchaseSchema,
  "production-runs": productionRunSchema,
  orders: orderSchema,
  visits: visitSchema,
  invoices: invoiceSchema,
  dispatches: dispatchSchema,
  payments: paymentSchema,
  overheads: overheadSchema,
  "price-list": priceListSchema,
  settings: settingsSchema,
} as const;

export const patchSchemas = {
  users: userSchema.partial(),
  products: productSchema.partial(),
  customers: customerSchema.partial(),
  suppliers: supplierSchema.partial(),
  "inventory-items": inventoryItemSchema.partial(),
  bom: bomSchema.partial(),
  "price-list": priceListSchema.partial(),
  overheads: overheadSchema.partial(),
  // Payments are deliberately immutable here: changing amount/invoice through
  // generic PATCH would bypass recordPayment's outstanding/cancelled checks.
} as const;

export const approveOrderSchema = z.object({
  lines: z.array(z.object({
    productId: id,
    qty: positiveInt.optional(),
    unitPricePaisa: paisa.optional(),
  })).optional(),
  createdBy: id.optional(),
});
