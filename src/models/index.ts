import mongoose, { models, Schema } from "mongoose";
import { auditPlugin } from "@/src/lib/audit";
import { gstinPattern, isValidGstin } from "@/src/lib/gstin";
import { indianStateNames } from "@/src/lib/indian-states";

const timestamps = true;
const ref = (model: string) => ({ type: Schema.Types.ObjectId, ref: model, required: true });

const userSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  username: { type: String, unique: true, sparse: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["salesman", "admin", "production", "accountant", "owner"], required: true },
  isActive: { type: Boolean, default: true },
  territory: String,
  assignedCustomers: [{ type: Schema.Types.ObjectId, ref: "Customer" }],
}, { timestamps });
userSchema.index({ role: 1, isActive: 1 });

const customerSchema = new Schema({
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ["retailer", "distributor"], required: true },
  gstin: { type: String, uppercase: true, trim: true, default: null, match: gstinPattern, validate: { validator: (value: unknown) => value == null || value === "" || isValidGstin(value), message: "Invalid GSTIN" } },
  state: { type: String, required: true, trim: true, enum: indianStateNames },
  address: String,
  phone: String,
  creditLimitPaisa: { type: Number, min: 0 },
  priceListId: { type: Schema.Types.ObjectId, ref: "PriceListEntry" },
  isActive: { type: Boolean, default: true },
}, { timestamps });
customerSchema.index({ name: 1 });

const supplierSchema = new Schema({
  name: { type: String, required: true, trim: true },
  gstin: { type: String, uppercase: true, trim: true, match: gstinPattern, validate: { validator: (value: unknown) => value == null || value === "" || isValidGstin(value), message: "Invalid GSTIN" } },
  state: { type: String, required: true, trim: true, enum: indianStateNames },
  contact: String,
  isActive: { type: Boolean, default: true },
}, { timestamps });

const inventoryItemSchema = new Schema({
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: ["raw_material", "packaging", "finished_good"], required: true },
  baseUnit: { type: String, enum: ["g", "ml", "piece", "packet"], required: true },
  unitsPerCarton: { type: Number, min: 1 },
  reorderLevel: { type: Number, min: 0, default: 0 },
  weightedAverageCostPaisa: { type: Number, min: 0, default: 0 },
  weightedAverageCostSubPaisa: { type: Number, min: 0 },
  costUpdatedAt: Date,
  isActive: { type: Boolean, default: true },
}, { timestamps });
inventoryItemSchema.index({ category: 1, isActive: 1 });

const productSchema = new Schema({
  name: { type: String, required: true, trim: true },
  sku: { type: String, trim: true, uppercase: true, sparse: true, unique: true },
  packSize: {
    value: { type: Number, required: true, min: 1 },
    unit: { type: String, enum: ["g", "kg", "ml", "L"], required: true },
  },
  baseUnit: { type: String, enum: ["packet"], default: "packet" },
  cartonSize: { type: Number, required: true, min: 1 },
  hsnCode: { type: String, required: true, trim: true },
  gstRate: { type: Number, required: true, min: 0, max: 100 },
  sellingPricePaisa: { type: Number, required: true, min: 0 },
  isActive: { type: Boolean, default: true },
}, { timestamps });

const bomSchema = new Schema({
  productId: ref("Product"),
  batchExpectedOutputQty: { type: Number, required: true, min: 1 },
  lines: [{
    itemId: ref("InventoryItem"),
    itemName: String,
    qtyPerBatch: { type: Number, required: true, min: 0 },
    unit: { type: String, enum: ["g", "kg", "ml", "L", "piece", "packet", "carton"], required: true },
  }],
  tolerancePct: { type: Number, min: 0, default: 3 },
  version: { type: Number, required: true, min: 1 },
  effectiveFrom: { type: Date, required: true },
  isActive: { type: Boolean, default: true },
}, { timestamps });
bomSchema.index({ productId: 1, version: 1 }, { unique: true });

const ledgerSchema = new Schema({
  itemId: { type: Schema.Types.ObjectId, required: true },
  itemKind: { type: String, enum: ["raw_material", "packaging", "finished_good"], required: true },
  direction: { type: String, enum: ["in", "out"], required: true },
  qtyBase: { type: Number, required: true, min: 1 },
  ratePaisaPerBaseUnit: { type: Number, min: 0, default: 0 },
  rateSubPaisaPerBaseUnit: { type: Number, min: 0 },
  totalValuePaisa: { type: Number, min: 0 },
  sourceType: {
    type: String,
    enum: ["opening_balance", "purchase", "production_issue", "production_output", "dispatch", "dispatch_return", "adjustment", "reversal"],
    required: true,
  },
  sourceId: { type: Schema.Types.ObjectId, required: true },
  lineKey: String,
  batchId: { type: Schema.Types.ObjectId, ref: "StockBatch" },
  batchNumber: { type: String, trim: true },
  expiryDate: Date,
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });
ledgerSchema.index({ itemId: 1, createdAt: -1 });
ledgerSchema.index({ itemId: 1, batchId: 1, createdAt: 1 });
ledgerSchema.index({ sourceType: 1, sourceId: 1 });
ledgerSchema.index({ sourceType: 1, sourceId: 1, lineKey: 1 }, { unique: true, partialFilterExpression: { lineKey: { $type: "string" } } });

const purchaseSchema = new Schema({
  supplierId: ref("Supplier"),
  lines: [{
    itemId: ref("InventoryItem"),
    itemName: String,
    qty: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true },
    qtyBase: { type: Number, required: true, min: 1 },
    ratePaisa: { type: Number, required: true, min: 0 },
    ratePaisaPerBaseUnit: { type: Number, required: true, min: 0 },
    rateSubPaisaPerBaseUnit: { type: Number, min: 0 },
    batchId: { type: Schema.Types.ObjectId, ref: "StockBatch" },
    batchNumber: { type: String, trim: true },
    expiryDate: Date,
  }],
  invoiceRefNumber: { type: String, trim: true },
  purchaseDate: { type: Date, required: true },
  status: { type: String, enum: ["draft", "posted", "cancelled"], default: "posted" },
  reversalId: { type: Schema.Types.ObjectId, ref: "ReversalEntry" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });
purchaseSchema.index({ supplierId: 1, purchaseDate: -1 });

const productionRunSchema = new Schema({
  productId: ref("Product"),
  bomIdUsed: ref("BOM"),
  bomSnapshot: {
    version: Number,
    batchExpectedOutputQty: Number,
    tolerancePct: Number,
    lines: [{
      itemId: Schema.Types.ObjectId,
      itemName: String,
      itemKind: { type: String, enum: ["raw_material", "packaging", "finished_good"] },
      baseUnit: { type: String, enum: ["g", "ml", "piece", "packet"] },
      qtyPerBatch: Number,
      unit: String,
      qtyBase: Number,
    }],
  },
  plannedOutputQty: { type: Number, required: true, min: 1 },
  issuedLines: [{
    itemId: ref("InventoryItem"),
    itemName: String,
    itemKind: { type: String, enum: ["raw_material", "packaging", "finished_good"] },
    qty: Number,
    unit: String,
    qtyBase: { type: Number, required: true, min: 1 },
    plannedQtyBase: Number,
    ratePaisaPerBaseUnit: Number,
    rateSubPaisaPerBaseUnit: Number,
    costPaisa: Number,
    variancePct: Number,
    flagged: Boolean,
    flagReason: String,
  }],
  actualOutputQty: { type: Number, required: true, min: 1 },
  outputBatchId: { type: Schema.Types.ObjectId, ref: "StockBatch" },
  outputBatchNumber: { type: String, trim: true },
  outputExpiryDate: Date,
  yieldVariancePct: Number,
  wastage: Schema.Types.Mixed,
  variances: Schema.Types.Mixed,
  varianceFlags: [String],
  materialCostPaisa: { type: Number, min: 0, default: 0 },
  overheadPaisa: { type: Number, min: 0, default: 0 },
  costPerPacketPaisa: { type: Number, min: 0, default: 0 },
  status: { type: String, enum: ["draft", "posted", "cancelled"], default: "draft" },
  runDate: { type: Date, required: true },
  reversalId: { type: Schema.Types.ObjectId, ref: "ReversalEntry" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });
productionRunSchema.index({ productId: 1, runDate: -1 });
productionRunSchema.index({ status: 1, runDate: -1 });

const orderSchema = new Schema({
  customerId: ref("Customer"),
  salesmanId: ref("User"),
  lines: [{
    productId: ref("Product"),
    productName: String,
    qty: { type: Number, required: true, min: 1 },
    unitPricePaisa: { type: Number, required: true, min: 0 },
  }],
  status: { type: String, enum: ["submitted", "approved", "rejected", "invoiced", "dispatched"], default: "submitted" },
  requestedAt: { type: Date, default: Date.now },
  clientRequestId: { type: String, trim: true },
  captureSource: { type: String, enum: ["online", "offline_sync"], default: "online" },
  stockCheckResult: Schema.Types.Mixed,
  rejectionReason: String,
  invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice" },
}, { timestamps });
orderSchema.index({ status: 1, requestedAt: -1 });
orderSchema.index({ customerId: 1, requestedAt: -1 });
orderSchema.index({ clientRequestId: 1 }, { unique: true, sparse: true });

const invoiceSchema = new Schema({
  orderId: ref("Order"),
  invoiceNumber: { type: String, required: true, unique: true },
  customerId: ref("Customer"),
  lines: [{
    productId: ref("Product"),
    productName: String,
    qty: { type: Number, required: true, min: 1 },
    hsnCode: { type: String, required: true },
    taxableValuePaisa: { type: Number, required: true, min: 0 },
    gstRate: { type: Number, required: true, min: 0 },
    cgstPaisa: { type: Number, required: true, min: 0, default: 0 },
    sgstPaisa: { type: Number, required: true, min: 0, default: 0 },
    igstPaisa: { type: Number, required: true, min: 0, default: 0 },
  }],
  placeOfSupplyState: { type: String, required: true },
  taxableValuePaisa: { type: Number, required: true, min: 0 },
  taxPaisa: { type: Number, required: true, min: 0, default: 0 },
  totalPaisa: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ["active", "cancelled"], default: "active" },
  creditNoteId: { type: Schema.Types.ObjectId, ref: "CreditNote" },
  reversalId: { type: Schema.Types.ObjectId, ref: "ReversalEntry" },
  invoiceDate: { type: Date, default: Date.now },
  eInvoiceIrn: String,
  eInvoiceQrPayload: String,
  eInvoiceAckNumber: String,
  eInvoiceAckAt: Date,
  eWayBillNumber: String,
  eWayBillGeneratedAt: Date,
}, { timestamps });
invoiceSchema.index({ customerId: 1, invoiceDate: -1 });

const dispatchSchema = new Schema({
  invoiceId: ref("Invoice"),
  lines: [{
    productId: ref("Product"),
    productName: String,
    qty: { type: Number, required: true, min: 1 },
    batchAllocations: [{
      batchId: { type: Schema.Types.ObjectId, ref: "StockBatch" },
      batchNumber: String,
      expiryDate: Date,
      qty: { type: Number, required: true, min: 1 },
    }],
  }],
  dispatchedAt: { type: Date, default: Date.now },
  status: { type: String, enum: ["active", "cancelled"], default: "active" },
  reversalId: { type: Schema.Types.ObjectId, ref: "ReversalEntry" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });

const paymentSchema = new Schema({
  invoiceId: ref("Invoice"),
  customerId: ref("Customer"),
  amountPaisa: { type: Number, required: true, min: 1 },
  method: { type: String, enum: ["cash", "upi", "bank_transfer", "cheque"], required: true },
  paidAt: { type: Date, default: Date.now },
  reference: String,
  status: { type: String, enum: ["active", "cancelled"], default: "active" },
  reversalId: { type: Schema.Types.ObjectId, ref: "ReversalEntry" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });
paymentSchema.index({ invoiceId: 1, paidAt: -1 });

const overheadSchema = new Schema({
  type: { type: String, enum: ["labour", "power", "gas", "other"], required: true },
  amountPaisa: { type: Number, required: true, min: 0 },
  period: String,
  productionRunId: { type: Schema.Types.ObjectId, ref: "ProductionRun" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });
overheadSchema.index({ productionRunId: 1 });

const auditSchema = new Schema({
  collectionName: { type: String, required: true },
  documentId: { type: Schema.Types.ObjectId, required: true },
  action: { type: String, enum: ["create", "update", "cancel"], required: true },
  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed,
  userId: { type: Schema.Types.ObjectId, ref: "User" },
  at: { type: Date, default: Date.now },
});
auditSchema.index({ collectionName: 1, documentId: 1, at: -1 });
auditSchema.index({ userId: 1, at: -1 });

const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 0 } }, { timestamps: false });

const stockLockSchema = new Schema({
  itemId: { type: Schema.Types.ObjectId, required: true, unique: true },
  version: { type: Number, default: 0 },
  reservedBaseQty: { type: Number, min: 0, default: 0 },
}, { timestamps });

const stockBalanceSchema = new Schema({
  itemId: { type: Schema.Types.ObjectId, required: true, unique: true },
  itemKind: { type: String, enum: ["raw_material", "packaging", "finished_good"], required: true },
  openingBaseQty: { type: Number, default: 0 },
  incomingBaseQty: { type: Number, default: 0 },
  outgoingBaseQty: { type: Number, default: 0 },
  closingBaseQty: { type: Number, default: 0 },
  lastLedgerAt: Date,
  rebuiltAt: { type: Date, default: Date.now },
}, { timestamps });

const creditNoteSchema = new Schema({
  invoiceId: ref("Invoice"),
  creditNoteNumber: { type: String, required: true, unique: true },
  customerId: ref("Customer"),
  reason: String,
  lines: [{
    productId: ref("Product"),
    productName: String,
    qty: Number,
    amountPaisa: Number,
  }],
  totalPaisa: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ["active", "cancelled"], default: "active" },
  reversalId: { type: Schema.Types.ObjectId, ref: "ReversalEntry" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });

const reversalEntrySchema = new Schema({
  sourceType: { type: String, enum: ["purchase", "production_run", "dispatch", "invoice"], required: true },
  sourceId: { type: Schema.Types.ObjectId, required: true },
  reason: String,
  lines: [{
    itemId: Schema.Types.ObjectId,
    itemKind: String,
    direction: String,
    qtyBase: Number,
    ledgerEntryId: Schema.Types.ObjectId,
  }],
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });

const priceListEntrySchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
  productId: ref("Product"),
  pricePaisa: { type: Number, required: true, min: 0 },
  effectiveFrom: { type: Date, default: Date.now },
}, { timestamps });
priceListEntrySchema.index({ customerId: 1, productId: 1, effectiveFrom: -1 });

const settingSchema = new Schema({
  key: { type: String, required: true, unique: true },
  value: Schema.Types.Mixed,
}, { timestamps });

const stockBatchSchema = new Schema({
  itemId: ref("InventoryItem"),
  itemKind: { type: String, enum: ["raw_material", "packaging", "finished_good"], required: true },
  batchNumber: { type: String, required: true, trim: true },
  expiryDate: Date,
  sourceType: { type: String, enum: ["purchase", "production_output", "adjustment"], required: true },
  sourceId: { type: Schema.Types.ObjectId, required: true },
  receivedAt: { type: Date, default: Date.now },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps });
stockBatchSchema.index({ itemId: 1, batchNumber: 1 }, { unique: true });
stockBatchSchema.index({ itemId: 1, expiryDate: 1 });

const visitSchema = new Schema({
  salesmanId: ref("User"),
  customerId: ref("Customer"),
  lat: { type: Number, required: true, min: -90, max: 90 },
  lng: { type: Number, required: true, min: -180, max: 180 },
  accuracyMeters: { type: Number, min: 0 },
  capturedAt: { type: Date, default: Date.now },
  source: { type: String, enum: ["gps", "manual"], default: "gps" },
  notes: String,
}, { timestamps });
visitSchema.index({ salesmanId: 1, capturedAt: -1 });
visitSchema.index({ customerId: 1, capturedAt: -1 });

const chatSessionSchema = new Schema({
  userId: ref("User"),
  title: { type: String, trim: true, default: "New chat" },
  role: { type: String, enum: ["salesman", "admin", "production", "accountant", "owner"], required: true },
  // Persisted interaction state so a conversation can pause for a clarifying question or a
  // confirmation and resume with full context on the next request.
  pending: Schema.Types.Mixed,
  lastToolAt: Date,
}, { timestamps: true });
chatSessionSchema.index({ userId: 1, role: 1, updatedAt: -1 });

const chatMessageSchema = new Schema({
  sessionId: ref("ChatSession"),
  role: { type: String, enum: ["user", "assistant", "tool", "system"], required: true },
  content: { type: String, default: "" },
  toolCalls: Schema.Types.Mixed,
  toolCallId: String,
  name: String,
  // Distinguishes ordinary chat text from structured answers / confirmations.
  meta: Schema.Types.Mixed,
}, { timestamps: true });
chatMessageSchema.index({ sessionId: 1, createdAt: 1 });

const auditedSchemas = [
  userSchema, customerSchema, supplierSchema, inventoryItemSchema, productSchema, bomSchema,
  ledgerSchema, purchaseSchema, productionRunSchema, orderSchema, invoiceSchema, dispatchSchema,
  paymentSchema, overheadSchema, creditNoteSchema, reversalEntrySchema, priceListEntrySchema, settingSchema,
  stockBatchSchema, visitSchema,
];
auditedSchemas.forEach((schema) => schema.plugin(auditPlugin));

export const User = models.User || mongoose.model("User", userSchema);
export const Customer = models.Customer || mongoose.model("Customer", customerSchema);
export const Supplier = models.Supplier || mongoose.model("Supplier", supplierSchema);
export const InventoryItem = models.InventoryItem || mongoose.model("InventoryItem", inventoryItemSchema);
export const Product = models.Product || mongoose.model("Product", productSchema);
export const BOM = models.BOM || mongoose.model("BOM", bomSchema);
export const StockLedgerEntry = models.StockLedgerEntry || mongoose.model("StockLedgerEntry", ledgerSchema);
export const Purchase = models.Purchase || mongoose.model("Purchase", purchaseSchema);
export const ProductionRun = models.ProductionRun || mongoose.model("ProductionRun", productionRunSchema);
export const Order = models.Order || mongoose.model("Order", orderSchema);
export const Invoice = models.Invoice || mongoose.model("Invoice", invoiceSchema);
export const Dispatch = models.Dispatch || mongoose.model("Dispatch", dispatchSchema);
export const Payment = models.Payment || mongoose.model("Payment", paymentSchema);
export const Overhead = models.Overhead || mongoose.model("Overhead", overheadSchema);
export const AuditLog = models.AuditLog || mongoose.model("AuditLog", auditSchema);
export const Counter = models.Counter || mongoose.model("Counter", counterSchema);
export const StockLock = models.StockLock || mongoose.model("StockLock", stockLockSchema);
export const StockBalance = models.StockBalance || mongoose.model("StockBalance", stockBalanceSchema);
export const CreditNote = models.CreditNote || mongoose.model("CreditNote", creditNoteSchema);
export const ReversalEntry = models.ReversalEntry || mongoose.model("ReversalEntry", reversalEntrySchema);
export const PriceListEntry = models.PriceListEntry || mongoose.model("PriceListEntry", priceListEntrySchema);
export const Setting = models.Setting || mongoose.model("Setting", settingSchema);
export const StockBatch = models.StockBatch || mongoose.model("StockBatch", stockBatchSchema);
export const Visit = models.Visit || mongoose.model("Visit", visitSchema);
export const ChatSession = models.ChatSession || mongoose.model("ChatSession", chatSessionSchema);
export const ChatMessage = models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema);

export const modelMap = {
  users: User,
  customers: Customer,
  suppliers: Supplier,
  "inventory-items": InventoryItem,
  products: Product,
  bom: BOM,
  purchases: Purchase,
  "production-runs": ProductionRun,
  orders: Order,
  invoices: Invoice,
  dispatches: Dispatch,
  payments: Payment,
  overheads: Overhead,
  "audit-logs": AuditLog,
  "stock-ledger": StockLedgerEntry,
  "stock-balances": StockBalance,
  "credit-notes": CreditNote,
  "reversal-entries": ReversalEntry,
  "price-list": PriceListEntry,
  settings: Setting,
  "stock-batches": StockBatch,
  visits: Visit,
  "chat-sessions": ChatSession,
  "chat-messages": ChatMessage,
} as const;
