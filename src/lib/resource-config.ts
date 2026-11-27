import { indianStateNames } from "@/src/lib/indian-states";

export type FieldType = "text" | "password" | "number" | "date" | "select" | "textarea" | "boolean" | "json" | "lines" | "packSize";
export type LineMode = "inventory" | "purchase" | "bom" | "production" | "order";

export type FieldConfig = {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  optionsResource?: string;
  optionLabelKey?: string;
  nullable?: boolean;
  paisa?: boolean;
  helper?: string;
  lineMode?: LineMode;
  wide?: boolean;
};

export type ColumnConfig = {
  key: string;
  label: string;
  format?: "text" | "paisa" | "unitRate" | "date" | "count" | "status" | "lines" | "coverage";
};

export type ActionConfig = {
  label: string;
  path: string;
  tone?: "primary" | "danger" | "muted";
};

export type ResourceConfig = {
  title: string;
  description: string;
  fields: FieldConfig[];
  columns: ColumnConfig[];
  readOnly?: boolean;
  actions?: ActionConfig[];
};

const idColumn: ColumnConfig = { key: "_id", label: "ID", format: "text" };

export const resourceConfigs: Record<string, ResourceConfig> = {
  products: {
    title: "Products",
    description: "Finished goods, pack sizes and pricing used across orders and costing.",
    fields: [
      { key: "name", label: "Product name", type: "text", required: true },
      { key: "sku", label: "SKU", type: "text" },
      { key: "packSize", label: "Pack size", type: "packSize", required: true },
      { key: "cartonSize", label: "Packets per carton", type: "number", required: true },
      { key: "hsnCode", label: "HSN code", type: "text", required: true },
      { key: "gstRate", label: "GST rate (%)", type: "number", required: true },
      { key: "sellingPricePaisa", label: "Selling price", type: "number", required: true, paisa: true },
      { key: "isActive", label: "Active", type: "boolean" },
    ],
    columns: [
      { key: "name", label: "Product" },
      { key: "packSize", label: "Pack size", format: "text" },
      { key: "cartonSize", label: "Carton", format: "count" },
      { key: "gstRate", label: "GST", format: "count" },
      { key: "sellingPricePaisa", label: "Price", format: "paisa" },
      { key: "isActive", label: "Status", format: "status" },
    ],
  },
  customers: {
    title: "Customers",
    description: "Retailers and distributors with the state used for GST place-of-supply rules.",
    fields: [
      { key: "name", label: "Customer name", type: "text", required: true },
      { key: "type", label: "Customer type", type: "select", options: ["retailer", "distributor"], required: true },
      { key: "gstin", label: "GSTIN", type: "text", nullable: true, helper: "Optional for unregistered buyers; checksum is verified." },
      { key: "state", label: "State", type: "select", options: indianStateNames, required: true },
      { key: "address", label: "Address", type: "textarea", wide: true },
      { key: "phone", label: "Phone", type: "text" },
      { key: "creditLimitPaisa", label: "Credit limit", type: "number", paisa: true },
      { key: "priceListId", label: "Customer price list", type: "select", optionsResource: "price-list", optionLabelKey: "productId", nullable: true },
      { key: "isActive", label: "Active", type: "boolean" },
    ],
    columns: [
      { key: "name", label: "Customer" },
      { key: "type", label: "Type", format: "text" },
      { key: "state", label: "State" },
      { key: "gstin", label: "GSTIN" },
      { key: "creditLimitPaisa", label: "Credit limit", format: "paisa" },
      { key: "isActive", label: "Status", format: "status" },
    ],
  },
  suppliers: {
    title: "Suppliers",
    description: "Vendors used when recording raw-material and packaging receipts.",
    fields: [
      { key: "name", label: "Supplier name", type: "text", required: true },
      { key: "gstin", label: "GSTIN", type: "text", nullable: true, helper: "Optional; checksum is verified when provided." },
      { key: "state", label: "State", type: "select", options: indianStateNames, required: true },
      { key: "contact", label: "Contact", type: "text" },
      { key: "isActive", label: "Active", type: "boolean" },
    ],
    columns: [
      { key: "name", label: "Supplier" },
      { key: "gstin", label: "GSTIN" },
      { key: "state", label: "State" },
      { key: "contact", label: "Contact" },
      { key: "isActive", label: "Status", format: "status" },
    ],
  },
  "inventory-items": {
    title: "Inventory items",
    description: "Raw materials and packaging with base units and reorder levels.",
    fields: [
      { key: "name", label: "Item name", type: "text", required: true },
      { key: "category", label: "Category", type: "select", options: ["raw_material", "packaging", "finished_good"], required: true },
      { key: "baseUnit", label: "Base unit", type: "select", options: ["g", "ml", "piece", "packet"], required: true },
      { key: "unitsPerCarton", label: "Units per carton", type: "number" },
      { key: "reorderLevel", label: "Reorder level (base units)", type: "number" },
      { key: "isActive", label: "Active", type: "boolean" },
    ],
    columns: [
      { key: "name", label: "Item" },
      { key: "category", label: "Category", format: "text" },
      { key: "baseUnit", label: "Base unit" },
      { key: "reorderLevel", label: "Reorder at", format: "count" },
      { key: "weightedAverageCostPaisa", label: "WAC", format: "unitRate" },
      { key: "isActive", label: "Status", format: "status" },
    ],
  },
  bom: {
    title: "Bills of materials",
    description: "Versioned input recipes. Historical production runs keep their own BOM snapshot.",
    fields: [
      { key: "productId", label: "Product", type: "select", optionsResource: "products", optionLabelKey: "name", required: true },
      { key: "batchExpectedOutputQty", label: "Expected output", type: "number", required: true },
      { key: "version", label: "Version", type: "number", required: true },
      { key: "effectiveFrom", label: "Effective from", type: "date", required: true },
      { key: "tolerancePct", label: "Variance tolerance (%)", type: "number" },
      { key: "lines", label: "BOM lines", type: "lines", lineMode: "bom", optionsResource: "inventory-items", optionLabelKey: "name", wide: true, required: true, helper: "Raw and packaging items consumed for one batch." },
      { key: "isActive", label: "Active", type: "boolean" },
    ],
    columns: [
      { key: "productId", label: "Product" },
      { key: "version", label: "Version", format: "count" },
      { key: "batchExpectedOutputQty", label: "Expected output", format: "count" },
      { key: "lines", label: "Lines", format: "lines" },
      { key: "effectiveFrom", label: "Effective", format: "date" },
    ],
  },
  purchases: {
    title: "Purchases",
    description: "Supplier receipts that create immutable incoming stock-ledger entries.",
    fields: [
      { key: "supplierId", label: "Supplier", type: "select", optionsResource: "suppliers", optionLabelKey: "name", required: true },
      { key: "purchaseDate", label: "Purchase date", type: "date", required: true },
      { key: "invoiceRefNumber", label: "Supplier invoice reference", type: "text" },
      { key: "lines", label: "Received lines", type: "lines", lineMode: "purchase", optionsResource: "inventory-items", optionLabelKey: "name", wide: true, required: true, helper: "Add a batch number and expiry date to track lots; FEFO dispatch consumes the earliest expiry first." },
    ],
    columns: [
      { key: "invoiceRefNumber", label: "Reference" },
      { key: "supplierId", label: "Supplier" },
      { key: "purchaseDate", label: "Date", format: "date" },
      { key: "lines", label: "Lines", format: "lines" },
      { key: "status", label: "Status", format: "status" },
    ],
  },
  "production-runs": {
    title: "Production runs",
    description: "Planned versus actual consumption with atomic stock issue and output entries.",
    fields: [
      { key: "productId", label: "Product", type: "select", optionsResource: "products", optionLabelKey: "name", required: true },
      { key: "runDate", label: "Run date", type: "date", required: true },
      { key: "issuedLines", label: "Actual issued quantities", type: "lines", lineMode: "production", optionsResource: "inventory-items", optionLabelKey: "name", wide: true, required: true },
      { key: "actualOutputQty", label: "Good output", type: "number", required: true },
      { key: "wastage", label: "Wastage map", type: "json", wide: true, helper: "JSON object, for example: {\"pouchesDamaged\": 6}" },
      { key: "overheads", label: "Run overheads", type: "json", wide: true, helper: "JSON array of { type, amountPaisa }" },
    ],
    columns: [
      { key: "productId", label: "Product" },
      { key: "runDate", label: "Date", format: "date" },
      { key: "plannedOutputQty", label: "Planned", format: "count" },
      { key: "actualOutputQty", label: "Actual", format: "count" },
      { key: "yieldVariancePct", label: "Yield variance", format: "count" },
      { key: "costPerPacketPaisa", label: "Cost / packet", format: "paisa" },
      { key: "status", label: "Status", format: "status" },
    ],
    actions: [{ label: "Reverse", path: "/api/production-runs/{id}/reverse", tone: "danger" }],
  },
  orders: {
    title: "Orders",
    description: "Sales orders with stock coverage snapshots, invoices and dispatch status.",
    fields: [
      { key: "customerId", label: "Customer", type: "select", optionsResource: "customers", optionLabelKey: "name", required: true },
      { key: "salesmanId", label: "Salesman", type: "select", optionsResource: "users", optionLabelKey: "name", required: true },
      { key: "lines", label: "Order lines", type: "lines", lineMode: "order", optionsResource: "products", optionLabelKey: "name", wide: true, required: true },
    ],
    columns: [
      { key: "_id", label: "Order" },
      { key: "customerId", label: "Customer" },
      { key: "lines", label: "Lines", format: "lines" },
      { key: "requestedAt", label: "Requested", format: "date" },
      { key: "stockCheckResult", label: "Stock check", format: "coverage" },
      { key: "status", label: "Status", format: "status" },
    ],
    actions: [
      { label: "Approve", path: "/api/orders/{id}/approve", tone: "primary" },
      { label: "Reject", path: "/api/orders/{id}/reject", tone: "muted" },
    ],
  },
  invoices: {
    title: "Invoices",
    description: "GST invoices generated by order approval with financial-year sequences.",
    fields: [],
    columns: [
      { key: "invoiceNumber", label: "Invoice" },
      { key: "customerId", label: "Customer" },
      { key: "lines", label: "Lines", format: "lines" },
      { key: "taxableValuePaisa", label: "Taxable", format: "paisa" },
      { key: "totalPaisa", label: "Total", format: "paisa" },
      { key: "status", label: "Status", format: "status" },
    ],
    readOnly: true,
    actions: [{ label: "Cancel", path: "/api/invoices/{id}/cancel", tone: "danger" }],
  },
  dispatches: {
    title: "Dispatches",
    description: "Finished-goods outbound movements tied to an invoice.",
    fields: [
      { key: "invoiceId", label: "Invoice", type: "select", optionsResource: "invoices", optionLabelKey: "invoiceNumber", required: true },
      { key: "lines", label: "Dispatch lines", type: "lines", lineMode: "order", optionsResource: "products", optionLabelKey: "name", wide: true, required: true },
    ],
    columns: [
      { key: "invoiceId", label: "Invoice" },
      { key: "lines", label: "Lines", format: "lines" },
      { key: "dispatchedAt", label: "Dispatched", format: "date" },
      { key: "status", label: "Status", format: "status" },
    ],
  },
  payments: {
    title: "Payments",
    description: "Collections posted against invoices for outstanding calculations.",
    fields: [
      { key: "invoiceId", label: "Invoice", type: "select", optionsResource: "invoices", optionLabelKey: "invoiceNumber", required: true },
      { key: "customerId", label: "Customer", type: "select", optionsResource: "customers", optionLabelKey: "name", required: true },
      { key: "amountPaisa", label: "Amount", type: "number", paisa: true, required: true },
      { key: "method", label: "Method", type: "select", options: ["cash", "upi", "bank_transfer", "cheque"], required: true },
      { key: "paidAt", label: "Paid at", type: "date" },
      { key: "reference", label: "Reference", type: "text" },
    ],
    columns: [
      { key: "invoiceId", label: "Invoice" },
      { key: "customerId", label: "Customer" },
      { key: "amountPaisa", label: "Amount", format: "paisa" },
      { key: "method", label: "Method", format: "text" },
      { key: "paidAt", label: "Paid", format: "date" },
      { key: "status", label: "Status", format: "status" },
    ],
  },
  overheads: {
    title: "Overheads",
    description: "Direct labour, power, gas and other costs allocated to production runs.",
    fields: [
      { key: "type", label: "Type", type: "select", options: ["labour", "power", "gas", "other"], required: true },
      { key: "amountPaisa", label: "Amount", type: "number", paisa: true, required: true },
      { key: "productionRunId", label: "Production run", type: "select", optionsResource: "production-runs", optionLabelKey: "_id" },
      { key: "period", label: "Period", type: "text" },
    ],
    columns: [
      { key: "type", label: "Type", format: "text" },
      { key: "amountPaisa", label: "Amount", format: "paisa" },
      { key: "productionRunId", label: "Run" },
      { key: "period", label: "Period" },
      { key: "createdAt", label: "Recorded", format: "date" },
    ],
  },
  visits: {
    title: "Visit log",
    description: "GPS-stamped salesman visits captured from the sales workspace.",
    fields: [],
    columns: [
      { key: "capturedAt", label: "Captured", format: "date" },
      { key: "salesmanId", label: "Salesman" },
      { key: "customerId", label: "Customer" },
      { key: "lat", label: "Latitude", format: "text" },
      { key: "lng", label: "Longitude", format: "text" },
      { key: "accuracyMeters", label: "Accuracy (m)", format: "count" },
    ],
    readOnly: true,
  },
  "audit-logs": {
    title: "Audit trail",
    description: "Automatic before-and-after record of every application mutation.",
    fields: [],
    columns: [
      { key: "collectionName", label: "Collection" },
      { key: "documentId", label: "Document", format: "text" },
      { key: "action", label: "Action", format: "status" },
      { key: "userId", label: "User" },
      { key: "at", label: "When", format: "date" },
    ],
    readOnly: true,
  },
  "price-list": {
    title: "Price lists",
    description: "Optional customer-specific prices. A blank customer means the price applies to every customer.",
    fields: [
      { key: "customerId", label: "Customer", type: "select", optionsResource: "customers", optionLabelKey: "name", nullable: true },
      { key: "productId", label: "Product", type: "select", optionsResource: "products", optionLabelKey: "name", required: true },
      { key: "pricePaisa", label: "Price", type: "number", paisa: true, required: true },
      { key: "effectiveFrom", label: "Effective from", type: "date", required: true },
    ],
    columns: [
      { key: "customerId", label: "Customer" },
      { key: "productId", label: "Product" },
      { key: "pricePaisa", label: "Price", format: "paisa" },
      { key: "effectiveFrom", label: "Effective", format: "date" },
    ],
  },
  users: {
    title: "Users",
    description: "Role-based team accounts. Passwords are hashed with bcrypt before storage.",
    fields: [
      { key: "name", label: "Full name", type: "text", required: true },
      { key: "email", label: "Email", type: "text", required: true },
      { key: "username", label: "Username", type: "text" },
      { key: "password", label: "Password", type: "password", required: true, helper: "Minimum 8 characters. Leave blank when editing to keep the current password." },
      { key: "role", label: "Role", type: "select", options: ["salesman", "admin", "production", "accountant", "owner"], required: true },
      { key: "territory", label: "Territory", type: "text" },
    ],
    columns: [
      { key: "name", label: "Name" },
      { key: "email", label: "Email" },
      { key: "username", label: "Username" },
      { key: "role", label: "Role", format: "status" },
      { key: "territory", label: "Territory" },
      { key: "isActive", label: "Status", format: "status" },
    ],
  },
};

export const resourceOrder = [
  "products",
  "customers",
  "suppliers",
  "inventory-items",
  "bom",
  "price-list",
  "purchases",
  "production-runs",
  "orders",
  "visits",
  "invoices",
  "dispatches",
  "payments",
  "overheads",
  "audit-logs",
  "users",
];

export function getNestedValue(row: Record<string, unknown>, key: string) {
  return key.split(".").reduce<unknown>((value, part) => {
    if (value && typeof value === "object") return (value as Record<string, unknown>)[part];
    return undefined;
  }, row);
}

export function setNestedValue(target: Record<string, unknown>, key: string, value: unknown) {
  const parts = key.split(".");
  let cursor = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    if (!cursor[part] || typeof cursor[part] !== "object") cursor[part] = {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = value;
}

export { idColumn };
