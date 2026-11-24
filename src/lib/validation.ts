import { z } from "zod";

const id = z.string().regex(/^[a-f\d]{24}$/i, "Invalid MongoDB id");
const paisa = z.number().int().nonnegative();
const positiveInt = z.number().int().positive();
const unit = z.enum(["g", "kg", "ml", "L", "piece", "packet", "carton"]);
const baseUnit = z.enum(["g", "ml", "piece", "packet"]);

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
  gstin: z.string().regex(/^[0-9A-Z]{15}$/).nullable().optional(),
  state: z.string().min(2),
  address: z.string().optional(),
  phone: z.string().optional(),
  creditLimitPaisa: paisa.optional(),
  priceListId: id.optional(),
  isActive: z.boolean().optional(),
});

const supplierSchema = z.object({
  name: z.string().min(2),
  gstin: z.string().regex(/^[0-9A-Z]{15}$/).optional().or(z.literal("")),
  state: z.string().min(2),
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

const purchaseSchema = z.object({
  supplierId: id,
  lines: z.array(z.object({
    itemId: id,
    qty: z.number().positive(),
    unit,
    ratePaisa: paisa,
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
  wastage: z.record(z.string(), z.number()).optional(),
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
  createdBy: id.optional(),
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
  placeOfSupplyState: z.string().min(2),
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
  invoices: invoiceSchema,
  dispatches: dispatchSchema,
  payments: paymentSchema,
  overheads: overheadSchema,
  settings: settingsSchema,
} as const;

export const patchSchemas = {
  users: userSchema.partial(),
  products: productSchema.partial(),
  customers: customerSchema.partial(),
  suppliers: supplierSchema.partial(),
  "inventory-items": inventoryItemSchema.partial(),
  bom: bomSchema.partial(),
  overheads: overheadSchema.partial(),
  payments: paymentSchema.partial(),
} as const;

export const approveOrderSchema = z.object({
  lines: z.array(z.object({
    productId: id,
    qty: positiveInt.optional(),
    unitPricePaisa: paisa.optional(),
  })).optional(),
  createdBy: id.optional(),
});
