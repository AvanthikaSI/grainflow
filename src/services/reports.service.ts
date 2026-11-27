import { Types } from "mongoose";
import { valuePaisaFromSubPaisaRate } from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { getStockSummary } from "@/src/lib/ledger";
import { dateFilter, formatRangeLabel, type ReportRange } from "@/src/lib/report-dates";
import { reportDefinitions, type ReportKey, type ReportPayload, type ReportSection } from "@/src/lib/reports";
import { getSettings } from "@/src/lib/settings";
import {
  InventoryItem,
  Invoice,
  Payment,
  ProductionRun,
  Purchase,
  StockLedgerEntry,
} from "@/src/models";

type Ref = { _id?: unknown; name?: string; invoiceNumber?: string; gstin?: string | null; state?: string; type?: string } | null;

type InvoiceLine = {
  productId?: unknown;
  productName?: string;
  qty: number;
  hsnCode?: string;
  taxableValuePaisa: number;
  gstRate?: number;
  cgstPaisa?: number;
  sgstPaisa?: number;
  igstPaisa?: number;
};

type ReportInvoice = {
  _id: Types.ObjectId;
  invoiceNumber: string;
  invoiceDate: Date;
  customerId?: Ref;
  lines: InvoiceLine[];
  placeOfSupplyState?: string;
  taxableValuePaisa: number;
  taxPaisa: number;
  totalPaisa: number;
};

type PurchaseLine = {
  itemId?: unknown;
  itemName?: string;
  qty: number;
  unit?: string;
  qtyBase?: number;
  ratePaisa: number;
  ratePaisaPerBaseUnit?: number;
};

type ReportPurchase = {
  _id: Types.ObjectId;
  supplierId?: Ref;
  lines: PurchaseLine[];
  invoiceRefNumber?: string;
  purchaseDate: Date;
};

type IssuedLine = {
  itemId?: unknown;
  itemName?: string;
  itemKind?: string;
  qty?: number;
  unit?: string;
  qtyBase: number;
  plannedQtyBase?: number;
  variancePct?: number;
  flagged?: boolean;
  flagReason?: string;
};

type ReportRun = {
  _id: Types.ObjectId;
  productId?: Ref;
  runDate: Date;
  plannedOutputQty: number;
  actualOutputQty: number;
  yieldVariancePct?: number;
  wastage?: Record<string, number>;
  varianceFlags?: string[];
  issuedLines: IssuedLine[];
};

type ReportPayment = {
  _id: Types.ObjectId;
  invoiceId?: Ref;
  customerId?: Ref;
  amountPaisa: number;
  method: string;
  paidAt: Date;
  reference?: string;
};

type LedgerRow = {
  _id: Types.ObjectId;
  itemId: Types.ObjectId;
  itemKind: string;
  direction: "in" | "out";
  qtyBase: number;
  ratePaisaPerBaseUnit?: number;
  rateSubPaisaPerBaseUnit?: number;
  totalValuePaisa?: number;
  sourceType: string;
  sourceId: Types.ObjectId;
  lineKey?: string;
  createdAt: Date;
};

const categoryLabels: Record<string, string> = {
  raw_material: "Raw material",
  packaging: "Packaging",
  finished_good: "Finished goods",
};

function refId(value: unknown) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value instanceof Types.ObjectId) return value.toString();
  if (typeof value === "object") {
    const id = (value as { _id?: unknown })._id;
    return id ? String(id) : "";
  }
  return String(value);
}

function refName(value: unknown, fallback = "—") {
  if (!value) return fallback;
  if (typeof value === "object" && "name" in value) return String((value as { name?: unknown }).name ?? fallback);
  return fallback;
}

function total(values: number[]) {
  return values.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

function rateValue(value: unknown) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function dateValue(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function categoryLabel(value: string) {
  return categoryLabels[value] ?? value.replaceAll("_", " ");
}

function wastageText(wastage: Record<string, number> | undefined) {
  if (!wastage) return "—";
  const entries = Object.entries(wastage).filter(([, value]) => Number(value) !== 0);
  return entries.length ? entries.map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`).join(", ") : "—";
}

function reportBase(key: ReportKey, range: ReportRange, generatedAt: Date): Omit<ReportPayload, "summary" | "sections" | "notes"> {
  const definition = reportDefinitions[key];
  return {
    key,
    title: definition.title,
    subtitle: definition.subtitle,
    generatedAt: generatedAt.toISOString(),
    rangeLabel: formatRangeLabel(range, generatedAt),
  };
}

function itemNames(lines: Array<{ itemName?: string; qty: number; unit?: string }>) {
  if (!lines.length) return "—";
  return lines.map((line) => `${line.itemName ?? "Item"} × ${line.qty}${line.unit ? ` ${line.unit}` : ""}`).join(", ");
}

function productNames(lines: InvoiceLine[]) {
  if (!lines.length) return "—";
  return lines.map((line) => `${line.productName ?? refName(line.productId, "Product")} × ${line.qty}`).join(", ");
}

function invoiceTax(line: InvoiceLine) {
  return rateValue(line.cgstPaisa) + rateValue(line.sgstPaisa) + rateValue(line.igstPaisa);
}

function statusOfPayment(method: string) {
  return method.replaceAll("_", " ");
}

async function salesReport(range: ReportRange, generatedAt: Date): Promise<ReportPayload> {
  const invoices = await Invoice.find({ status: "active", ...dateFilter("invoiceDate", range) })
    .populate("customerId", "name gstin state type")
    .sort({ invoiceDate: 1, invoiceNumber: 1 })
    .lean() as unknown as ReportInvoice[];

  const customerTotals = new Map<string, {
    customer: string;
    gstin: string;
    state: string;
    invoices: number;
    qty: number;
    taxable: number;
    tax: number;
    value: number;
  }>();
  const productTotals = new Map<string, {
    product: string;
    hsn: string;
    qty: number;
    taxable: number;
    tax: number;
    value: number;
    invoices: Set<string>;
  }>();

  const invoiceRows = invoices.map((invoice) => {
    const customer = invoice.customerId;
    const customerId = refId(customer) || "unregistered";
    const customerName = customer?.name ?? "Customer";
    const qty = total(invoice.lines.map((line) => Number(line.qty)));
    const customerRow = customerTotals.get(customerId) ?? {
      customer: customerName,
      gstin: customer?.gstin ?? "",
      state: customer?.state ?? invoice.placeOfSupplyState ?? "",
      invoices: 0,
      qty: 0,
      taxable: 0,
      tax: 0,
      value: 0,
    };
    customerRow.invoices += 1;
    customerRow.qty += qty;
    customerRow.taxable += Number(invoice.taxableValuePaisa ?? 0);
    customerRow.tax += Number(invoice.taxPaisa ?? 0);
    customerRow.value += Number(invoice.totalPaisa ?? 0);
    customerTotals.set(customerId, customerRow);

    for (const line of invoice.lines) {
      const key = refId(line.productId) || line.productName || "product";
      const productRow = productTotals.get(key) ?? {
        product: line.productName ?? refName(line.productId, "Product"),
        hsn: line.hsnCode ?? "—",
        qty: 0,
        taxable: 0,
        tax: 0,
        value: 0,
        invoices: new Set<string>(),
      };
      productRow.qty += Number(line.qty ?? 0);
      productRow.taxable += Number(line.taxableValuePaisa ?? 0);
      productRow.tax += invoiceTax(line);
      productRow.value += Number(line.taxableValuePaisa ?? 0) + invoiceTax(line);
      productRow.invoices.add(invoice._id.toString());
      productTotals.set(key, productRow);
    }

    return {
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: dateValue(invoice.invoiceDate),
      customer: customerName,
      gstin: customer?.gstin ?? "Unregistered",
      placeOfSupply: customer?.state ?? invoice.placeOfSupplyState ?? "—",
      products: productNames(invoice.lines),
      qty,
      taxable: Number(invoice.taxableValuePaisa ?? 0),
      tax: Number(invoice.taxPaisa ?? 0),
      value: Number(invoice.totalPaisa ?? 0),
    };
  });

  const totalTaxable = total(invoices.map((invoice) => Number(invoice.taxableValuePaisa ?? 0)));
  const totalTax = total(invoices.map((invoice) => Number(invoice.taxPaisa ?? 0)));
  const totalValue = total(invoices.map((invoice) => Number(invoice.totalPaisa ?? 0)));
  const totalQty = total(invoices.map((invoice) => total(invoice.lines.map((line) => Number(line.qty ?? 0)))));

  const sections: ReportSection[] = [
    {
      key: "sales-invoices",
      title: "Invoice register",
      description: "Active invoices in the selected invoice-date range. Cancelled invoices are excluded from report totals.",
      columns: [
        { key: "invoiceNumber", label: "Invoice", width: 78 },
        { key: "invoiceDate", label: "Date", format: "date", width: 72 },
        { key: "customer", label: "Customer", width: 120 },
        { key: "gstin", label: "GSTIN", width: 110 },
        { key: "placeOfSupply", label: "Place of supply", width: 100 },
        { key: "products", label: "Products / quantity", width: 180 },
        { key: "qty", label: "Qty", format: "number", width: 55 },
        { key: "taxable", label: "Taxable", format: "money", width: 85 },
        { key: "tax", label: "GST", format: "money", width: 80 },
        { key: "value", label: "Total", format: "money", width: 90 },
      ],
      rows: invoiceRows,
      totals: { invoiceNumber: "Total", qty: totalQty, taxable: totalTaxable, tax: totalTax, value: totalValue },
    },
    {
      key: "sales-customers",
      title: "Customer-wise sales",
      columns: [
        { key: "customer", label: "Customer", width: 150 },
        { key: "gstin", label: "GSTIN", width: 120 },
        { key: "state", label: "State", width: 110 },
        { key: "invoices", label: "Invoices", format: "number", width: 65 },
        { key: "qty", label: "Quantity", format: "number", width: 70 },
        { key: "taxable", label: "Taxable", format: "money", width: 90 },
        { key: "tax", label: "GST", format: "money", width: 80 },
        { key: "value", label: "Total", format: "money", width: 95 },
      ],
      rows: Array.from(customerTotals.values()).sort((a, b) => b.value - a.value),
      totals: {
        customer: "Total",
        invoices: invoices.length,
        qty: totalQty,
        taxable: totalTaxable,
        tax: totalTax,
        value: totalValue,
      },
    },
    {
      key: "sales-products",
      title: "Product-wise sales",
      columns: [
        { key: "product", label: "Product", width: 170 },
        { key: "hsn", label: "HSN", width: 70 },
        { key: "invoices", label: "Invoices", format: "number", width: 65 },
        { key: "qty", label: "Quantity", format: "number", width: 70 },
        { key: "taxable", label: "Taxable", format: "money", width: 90 },
        { key: "tax", label: "GST", format: "money", width: 80 },
        { key: "value", label: "Total", format: "money", width: 95 },
      ],
      rows: Array.from(productTotals.values())
        .map((row) => ({ ...row, invoices: row.invoices.size }))
        .sort((a, b) => b.value - a.value),
      totals: { product: "Total", qty: totalQty, taxable: totalTaxable, tax: totalTax, value: totalValue },
    },
  ];

  return {
    ...reportBase("sales", range, generatedAt),
    summary: [
      { label: "Invoices", value: invoices.length, format: "number", note: "Active invoices in range" },
      { label: "Taxable value", value: totalTaxable, format: "money", note: "Before GST" },
      { label: "GST", value: totalTax, format: "money", note: "CGST + SGST + IGST" },
      { label: "Invoice value", value: totalValue, format: "money", note: "Taxable value plus GST" },
    ],
    sections,
    notes: [
      "The register is derived from active invoices and their stored GST line values; cancelled invoices are omitted from every total.",
      "Customer totals include unregistered buyers grouped by customer master record. Product totals group invoice lines by product id.",
    ],
  };
}

async function gstReport(range: ReportRange, generatedAt: Date): Promise<ReportPayload> {
  const [invoices, settings] = await Promise.all([
    Invoice.find({ status: "active", ...dateFilter("invoiceDate", range) })
      .select("invoiceNumber invoiceDate placeOfSupplyState lines taxableValuePaisa taxPaisa totalPaisa")
      .lean() as unknown as ReportInvoice[],
    getSettings(),
  ]);

  const rateRows = new Map<string, {
    gstRate: number;
    supplyType: string;
    invoices: Set<string>;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    tax: number;
    value: number;
  }>();
  const supplyRows = new Map<string, {
    supplyType: string;
    invoices: Set<string>;
    taxable: number;
    cgst: number;
    sgst: number;
    igst: number;
    tax: number;
    value: number;
  }>();

  for (const invoice of invoices) {
    const lineCgst = total(invoice.lines.map((line) => rateValue(line.cgstPaisa)));
    const lineSgst = total(invoice.lines.map((line) => rateValue(line.sgstPaisa)));
    const lineIgst = total(invoice.lines.map((line) => rateValue(line.igstPaisa)));
    const intra = lineCgst + lineSgst > 0 || (!lineIgst && Boolean(settings.homeState) && invoice.placeOfSupplyState === settings.homeState);
    const supplyType = intra ? "Intra-state (CGST + SGST)" : "Inter-state (IGST)";
    const supplyRow = supplyRows.get(supplyType) ?? {
      supplyType,
      invoices: new Set<string>(),
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      tax: 0,
      value: 0,
    };
    supplyRow.invoices.add(invoice._id.toString());
    supplyRow.taxable += Number(invoice.taxableValuePaisa ?? 0);
    supplyRow.cgst += lineCgst;
    supplyRow.sgst += lineSgst;
    supplyRow.igst += lineIgst;
    supplyRow.tax += Number(invoice.taxPaisa ?? 0);
    supplyRow.value += Number(invoice.totalPaisa ?? 0);
    supplyRows.set(supplyType, supplyRow);

    for (const line of invoice.lines) {
      const rate = Number(line.gstRate ?? 0);
      const key = `${rate}|${supplyType}`;
      const row = rateRows.get(key) ?? {
        gstRate: rate,
        supplyType,
        invoices: new Set<string>(),
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        tax: 0,
        value: 0,
      };
      const lineTax = invoiceTax(line);
      row.invoices.add(invoice._id.toString());
      row.taxable += Number(line.taxableValuePaisa ?? 0);
      row.cgst += rateValue(line.cgstPaisa);
      row.sgst += rateValue(line.sgstPaisa);
      row.igst += rateValue(line.igstPaisa);
      row.tax += lineTax;
      row.value += Number(line.taxableValuePaisa ?? 0) + lineTax;
      rateRows.set(key, row);
    }
  }

  const rateValues = Array.from(rateRows.values())
    .map((row) => ({ ...row, invoices: row.invoices.size }))
    .sort((a, b) => a.gstRate - b.gstRate || a.supplyType.localeCompare(b.supplyType));
  const supplyValues = Array.from(supplyRows.values())
    .map((row) => ({ ...row, invoices: row.invoices.size }))
    .sort((a, b) => a.supplyType.localeCompare(b.supplyType));

  const totalTaxable = total(rateValues.map((row) => row.taxable));
  const totalCgst = total(rateValues.map((row) => row.cgst));
  const totalSgst = total(rateValues.map((row) => row.sgst));
  const totalIgst = total(rateValues.map((row) => row.igst));
  const totalTax = total(rateValues.map((row) => row.tax));
  const totalValue = total(rateValues.map((row) => row.value));

  const taxColumns = [
    { key: "taxable", label: "Taxable", format: "money" as const, width: 90 },
    { key: "cgst", label: "CGST", format: "money" as const, width: 80 },
    { key: "sgst", label: "SGST", format: "money" as const, width: 80 },
    { key: "igst", label: "IGST", format: "money" as const, width: 80 },
    { key: "tax", label: "Total tax", format: "money" as const, width: 85 },
    { key: "value", label: "Invoice value", format: "money" as const, width: 95 },
  ];

  return {
    ...reportBase("gst", range, generatedAt),
    summary: [
      { label: "Taxable outward", value: totalTaxable, format: "money", note: "GSTR-3B 3.1(a) taxable value" },
      { label: "CGST", value: totalCgst, format: "money", note: "Intra-state central tax" },
      { label: "SGST", value: totalSgst, format: "money", note: "Intra-state state tax" },
      { label: "IGST", value: totalIgst, format: "money", note: "Inter-state integrated tax" },
      { label: "Total GST", value: totalTax, format: "money", note: "Outward tax liability before adjustments" },
    ],
    sections: [
      {
        key: "gst-rates",
        title: "Rate-wise outward supply",
        description: "GSTR-1 rate-wise outward supplies, split by intra-state and inter-state supply.",
        columns: [
          { key: "gstRate", label: "GST rate", format: "percent", width: 65 },
          { key: "supplyType", label: "Place of supply", width: 165 },
          { key: "invoices", label: "Invoices", format: "number", width: 65 },
          ...taxColumns,
        ],
        rows: rateValues,
        totals: {
          gstRate: "Total",
          invoices: invoices.length,
          taxable: totalTaxable,
          cgst: totalCgst,
          sgst: totalSgst,
          igst: totalIgst,
          tax: totalTax,
          value: totalValue,
        },
      },
      {
        key: "gst-supply-type",
        title: "Place-of-supply summary",
        description: "Intra-state invoices carry CGST + SGST; inter-state invoices carry IGST.",
        columns: [
          { key: "supplyType", label: "Supply type", width: 180 },
          { key: "invoices", label: "Invoices", format: "number", width: 65 },
          ...taxColumns,
        ],
        rows: supplyValues,
        totals: { supplyType: "Total", invoices: invoices.length, taxable: totalTaxable, cgst: totalCgst, sgst: totalSgst, igst: totalIgst, tax: totalTax, value: totalValue },
      },
    ],
    notes: [
      "GSTR-1 mapping: the rate-wise outward supply rows map to the GSTR-1 B2B/B2C rate-wise sections; invoice number, date, customer GSTIN, place of supply and HSN should be reconciled against the sales register.",
      "GSTR-3B mapping: taxable outward supply maps to table 3.1(a); CGST, SGST and IGST map to the corresponding outward tax liabilities. This report is a reconciliation view, not a filing file.",
      "Values come from the GST lines stored on active invoices. The factory home state determines whether an invoice is intra-state or inter-state.",
    ],
  };
}

async function purchaseReport(range: ReportRange, generatedAt: Date): Promise<ReportPayload> {
  const purchases = await Purchase.find({ status: "posted", ...dateFilter("purchaseDate", range) })
    .populate("supplierId", "name gstin state")
    .sort({ purchaseDate: 1, createdAt: 1 })
    .lean() as unknown as ReportPurchase[];

  const itemIds = new Set<string>();
  for (const purchase of purchases) {
    for (const line of purchase.lines) {
      const id = refId(line.itemId);
      if (id) itemIds.add(id);
    }
  }
  const items = await InventoryItem.find({ _id: { $in: Array.from(itemIds).filter((id) => Types.ObjectId.isValid(id)) } })
    .select("name category baseUnit")
    .lean();
  const itemMeta = new Map(items.map((item) => [item._id.toString(), item]));

  const supplierTotals = new Map<string, {
    supplier: string;
    gstin: string;
    state: string;
    purchases: number;
    lines: number;
    value: number;
  }>();
  const itemTotals = new Map<string, {
    item: string;
    category: string;
    unit: string;
    qty: number;
    value: number;
    purchases: Set<string>;
  }>();

  const purchaseRows = purchases.map((purchase) => {
    const supplier = purchase.supplierId;
    const supplierId = refId(supplier) || "supplier";
    const amount = total(purchase.lines.map((line) => Math.round(Number(line.qty ?? 0) * Number(line.ratePaisa ?? 0))));
    const supplierRow = supplierTotals.get(supplierId) ?? {
      supplier: supplier?.name ?? "Supplier",
      gstin: supplier?.gstin ?? "",
      state: supplier?.state ?? "",
      purchases: 0,
      lines: 0,
      value: 0,
    };
    supplierRow.purchases += 1;
    supplierRow.lines += purchase.lines.length;
    supplierRow.value += amount;
    supplierTotals.set(supplierId, supplierRow);

    for (const line of purchase.lines) {
      const itemId = refId(line.itemId) || line.itemName || "item";
      const meta = itemMeta.get(itemId);
      const itemRow = itemTotals.get(itemId) ?? {
        item: line.itemName ?? meta?.name ?? "Item",
        category: categoryLabel(meta?.category ?? "raw_material"),
        unit: meta?.baseUnit ?? "unit",
        qty: 0,
        value: 0,
        purchases: new Set<string>(),
      };
      itemRow.qty += Number(line.qtyBase ?? line.qty ?? 0);
      itemRow.value += Math.round(Number(line.qty ?? 0) * Number(line.ratePaisa ?? 0));
      itemRow.purchases.add(purchase._id.toString());
      itemTotals.set(itemId, itemRow);
    }

    return {
      purchaseDate: dateValue(purchase.purchaseDate),
      reference: purchase.invoiceRefNumber || "—",
      supplier: supplier?.name ?? "Supplier",
      gstin: supplier?.gstin ?? "Unregistered",
      state: supplier?.state ?? "—",
      lines: purchase.lines.length,
      items: itemNames(purchase.lines.map((line) => ({ itemName: line.itemName, qty: line.qty, unit: line.unit }))),
      value: amount,
    };
  });

  const totalValue = total(purchaseRows.map((row) => row.value));
  const totalLines = total(purchaseRows.map((row) => row.lines));

  return {
    ...reportBase("purchases", range, generatedAt),
    summary: [
      { label: "Purchases", value: purchases.length, format: "number", note: "Posted supplier receipts" },
      { label: "Suppliers", value: supplierTotals.size, format: "number", note: "Suppliers in range" },
      { label: "Receipt lines", value: totalLines, format: "number", note: "Item lines received" },
      { label: "Purchase value", value: totalValue, format: "money", note: "Quantity × recorded rate" },
    ],
    sections: [
      {
        key: "purchase-register",
        title: "Purchase register",
        description: "Posted purchases in the selected purchase-date range. Draft and cancelled purchases are excluded.",
        columns: [
          { key: "purchaseDate", label: "Date", format: "date", width: 72 },
          { key: "reference", label: "Supplier reference", width: 100 },
          { key: "supplier", label: "Supplier", width: 130 },
          { key: "gstin", label: "GSTIN", width: 110 },
          { key: "state", label: "State", width: 100 },
          { key: "lines", label: "Lines", format: "number", width: 55 },
          { key: "items", label: "Items / quantity", width: 220 },
          { key: "value", label: "Value", format: "money", width: 95 },
        ],
        rows: purchaseRows,
        totals: { purchaseDate: "Total", lines: totalLines, value: totalValue },
      },
      {
        key: "purchase-suppliers",
        title: "Supplier-wise purchases",
        columns: [
          { key: "supplier", label: "Supplier", width: 160 },
          { key: "gstin", label: "GSTIN", width: 120 },
          { key: "state", label: "State", width: 110 },
          { key: "purchases", label: "Purchases", format: "number", width: 70 },
          { key: "lines", label: "Lines", format: "number", width: 60 },
          { key: "value", label: "Value", format: "money", width: 100 },
        ],
        rows: Array.from(supplierTotals.values()).sort((a, b) => b.value - a.value),
        totals: { supplier: "Total", purchases: purchases.length, lines: totalLines, value: totalValue },
      },
      {
        key: "purchase-items",
        title: "Item-wise purchases",
        description: "Quantities are converted to each item's base unit before aggregation.",
        columns: [
          { key: "item", label: "Item", width: 170 },
          { key: "category", label: "Category", width: 100 },
          { key: "unit", label: "Base unit", width: 70 },
          { key: "purchases", label: "Purchases", format: "number", width: 70 },
          { key: "qty", label: "Quantity", format: "number", width: 80 },
          { key: "value", label: "Value", format: "money", width: 100 },
        ],
        rows: Array.from(itemTotals.values())
          .map((row) => ({ ...row, purchases: row.purchases.size }))
          .sort((a, b) => b.value - a.value),
        totals: { item: "Total", value: totalValue },
      },
    ],
    notes: [
      "Only posted purchases are included. Draft and cancelled purchases stay out of the register and its totals.",
      "Purchase value is calculated from the recorded line quantity and rate. Base quantities are converted from the purchase unit for item-wise aggregation.",
    ],
  };
}

async function stockReport(range: ReportRange, generatedAt: Date): Promise<ReportPayload> {
  const [summary, entries] = await Promise.all([
    getStockSummary({ from: range.from, to: range.to }),
    StockLedgerEntry.find(dateFilter("createdAt", range))
      .sort({ createdAt: 1 })
      .lean() as unknown as LedgerRow[],
  ]);

  const summaryById = new Map(summary.map((row) => [row.itemId, row]));
  const stockSections: ReportSection[] = ["raw_material", "packaging", "finished_good"].map((kind) => {
    const rows = summary
      .filter((row) => row.itemKind === kind)
      .map((row) => ({
        item: row.name,
        opening: row.openingBaseQty,
        incoming: row.incomingBaseQty,
        outgoing: row.outgoingBaseQty,
        closing: row.closingBaseQty,
        unit: row.baseUnit,
        low: row.low ? "Yes" : "No",
      }));
    return {
      key: `stock-${kind}`,
      title: categoryLabel(kind),
      description: `Items with ledger activity in or before this period. Quantities are in each item's base unit.`,
      columns: [
        { key: "item", label: "Item", width: 190 },
        { key: "opening", label: "Opening", format: "number", width: 75 },
        { key: "incoming", label: "Receipts", format: "number", width: 75 },
        { key: "outgoing", label: "Issues", format: "number", width: 75 },
        { key: "closing", label: "Closing", format: "number", width: 75 },
        { key: "unit", label: "Unit", width: 55 },
        { key: "low", label: "At / below reorder", width: 95 },
      ],
      rows,
    };
  });

  const ledgerRows = entries.map((entry) => {
    const meta = summaryById.get(entry.itemId.toString());
    const qty = Number(entry.qtyBase ?? 0);
    const value = entry.totalValuePaisa !== undefined
      ? Number(entry.totalValuePaisa)
      : entry.rateSubPaisaPerBaseUnit
        ? valuePaisaFromSubPaisaRate(qty, Number(entry.rateSubPaisaPerBaseUnit))
        : Math.round(qty * Number(entry.ratePaisaPerBaseUnit ?? 0));
    return {
      date: dateValue(entry.createdAt),
      item: meta?.name ?? "Item",
      category: categoryLabel(entry.itemKind),
      direction: entry.direction === "in" ? "In" : "Out",
      qty,
      unit: meta?.baseUnit ?? "unit",
      rate: Number(entry.ratePaisaPerBaseUnit ?? 0),
      value,
      source: entry.sourceType.replaceAll("_", " "),
      reference: entry.sourceId.toString(),
    };
  });

  return {
    ...reportBase("stock", range, generatedAt),
    summary: [
      { label: "Tracked items", value: summary.length, format: "number", note: "Items with ledger balances" },
      { label: "Low stock", value: summary.filter((row) => row.low).length, format: "number", note: "At or below reorder level" },
      { label: "Ledger entries", value: ledgerRows.length, format: "number", note: "Movements posted in range" },
      { label: "Stock categories", value: new Set(summary.map((row) => row.itemKind)).size, format: "number", note: "Raw, packaging and finished goods" },
    ],
    sections: [
      ...stockSections,
      {
        key: "stock-ledger",
        title: "Stock ledger",
        description: "Every movement is traceable to its source document through the reference id.",
        columns: [
          { key: "date", label: "Posted", format: "date", width: 72 },
          { key: "item", label: "Item", width: 150 },
          { key: "category", label: "Category", width: 90 },
          { key: "direction", label: "In / out", width: 55 },
          { key: "qty", label: "Quantity", format: "number", width: 70 },
          { key: "unit", label: "Unit", width: 50 },
          { key: "rate", label: "Rate", format: "money", width: 80 },
          { key: "value", label: "Value", format: "money", width: 85 },
          { key: "source", label: "Source", width: 95 },
          { key: "reference", label: "Reference", width: 120 },
        ],
        rows: ledgerRows,
      },
    ],
    notes: [
      "Stock balances follow opening + receipts − issues = closing. The ledger uses immutable entries; reversals are posted as new movements rather than deleting history.",
      "Quantities are never added across different base units; each category table and item row is unit-correct.",
      "The stock ledger date is the posting timestamp, not the business date on the source document.",
    ],
  };
}

async function productionReport(range: ReportRange, generatedAt: Date): Promise<ReportPayload> {
  const runs = await ProductionRun.find({ status: "posted", ...dateFilter("runDate", range) })
    .populate("productId", "name sku")
    .sort({ runDate: 1, createdAt: 1 })
    .lean() as unknown as ReportRun[];

  const itemIds = new Set<string>();
  for (const run of runs) {
    for (const line of run.issuedLines) {
      const id = refId(line.itemId);
      if (id) itemIds.add(id);
    }
  }
  const items = await InventoryItem.find({ _id: { $in: Array.from(itemIds).filter((id) => Types.ObjectId.isValid(id)) } })
    .select("name category baseUnit")
    .lean();
  const itemMeta = new Map(items.map((item) => [item._id.toString(), item]));

  const runRows: Array<Record<string, string | number>> = [];
  const componentDetailRows: Array<Record<string, string | number>> = [];
  const productTotals = new Map<string, {
    product: string;
    runs: number;
    plannedOutput: number;
    actualOutput: number;
    flaggedRuns: number;
  }>();
  const componentTotals = new Map<string, {
    item: string;
    category: string;
    unit: string;
    runs: Set<string>;
    planned: number;
    actual: number;
    flagged: number;
  }>();

  for (const run of runs) {
    const productName = run.productId?.name ?? "Product";
    const productId = refId(run.productId) || productName;
    const plannedComponents = total(run.issuedLines.map((line) => Number(line.plannedQtyBase ?? 0)));
    const actualComponents = total(run.issuedLines.map((line) => Number(line.qtyBase ?? 0)));
    const flagged = run.issuedLines.filter((line) => line.flagged).length;
    const productRow = productTotals.get(productId) ?? {
      product: productName,
      runs: 0,
      plannedOutput: 0,
      actualOutput: 0,
      flaggedRuns: 0,
    };
    productRow.runs += 1;
    productRow.plannedOutput += Number(run.plannedOutputQty ?? 0);
    productRow.actualOutput += Number(run.actualOutputQty ?? 0);
    if ((run.varianceFlags?.length ?? 0) > 0 || flagged > 0) productRow.flaggedRuns += 1;
    productTotals.set(productId, productRow);

    runRows.push({
      date: dateValue(run.runDate),
      product: productName,
      plannedOutput: Number(run.plannedOutputQty ?? 0),
      actualOutput: Number(run.actualOutputQty ?? 0),
      yieldVariance: Number(run.yieldVariancePct ?? 0),
      components: run.issuedLines.length,
      flaggedComponents: flagged,
      wastage: wastageText(run.wastage),
      flags: run.varianceFlags?.length ? run.varianceFlags.join(", ") : "—",
    });

    for (const line of run.issuedLines) {
      const itemId = refId(line.itemId) || line.itemName || "item";
      const meta = itemMeta.get(itemId);
      const unit = meta?.baseUnit ?? line.unit ?? "unit";
      const category = categoryLabel(meta?.category ?? line.itemKind ?? "raw_material");
      const planned = Number(line.plannedQtyBase ?? 0);
      const actual = Number(line.qtyBase ?? 0);
      const variance = actual - planned;
      const variancePct = Number.isFinite(Number(line.variancePct))
        ? Number(line.variancePct)
        : planned > 0 ? Math.round(((actual - planned) / planned) * 10000) / 100 : 0;
      const componentRow = componentTotals.get(`${itemId}|${unit}`) ?? {
        item: line.itemName ?? meta?.name ?? "Item",
        category,
        unit,
        runs: new Set<string>(),
        planned: 0,
        actual: 0,
        flagged: 0,
      };
      componentRow.runs.add(run._id.toString());
      componentRow.planned += planned;
      componentRow.actual += actual;
      if (line.flagged) componentRow.flagged += 1;
      componentTotals.set(`${itemId}|${unit}`, componentRow);

      componentDetailRows.push({
        date: dateValue(run.runDate),
        product: productName,
        item: line.itemName ?? meta?.name ?? "Item",
        category,
        unit,
        planned,
        actual,
        variance,
        variancePct,
        flag: line.flagged ? "Flagged" : "Within tolerance",
        reason: line.flagReason ?? "—",
      });
    }
  }

  const totalPlannedOutput = total(runs.map((run) => Number(run.plannedOutputQty ?? 0)));
  const totalActualOutput = total(runs.map((run) => Number(run.actualOutputQty ?? 0)));
  const aggregateYield = totalPlannedOutput > 0
    ? Math.round(((totalActualOutput - totalPlannedOutput) / totalPlannedOutput) * 10000) / 100
    : 0;

  return {
    ...reportBase("production", range, generatedAt),
    summary: [
      { label: "Posted runs", value: runs.length, format: "number", note: "Runs in the selected date range" },
      { label: "Planned output", value: totalPlannedOutput, format: "number", note: "Packets expected from the BOM" },
      { label: "Actual output", value: totalActualOutput, format: "number", note: "Good packets produced" },
      { label: "Yield variance", value: aggregateYield, format: "percent", note: "(Actual − planned) ÷ planned" },
      { label: "Flagged runs", value: Array.from(productTotals.values()).reduce((sum, row) => sum + row.flaggedRuns, 0), format: "number", note: "Runs outside tolerance" },
    ],
    sections: [
      {
        key: "production-runs",
        title: "Production runs",
        columns: [
          { key: "date", label: "Run date", format: "date", width: 72 },
          { key: "product", label: "Product", width: 145 },
          { key: "plannedOutput", label: "Planned output", format: "number", width: 80 },
          { key: "actualOutput", label: "Actual output", format: "number", width: 80 },
          { key: "yieldVariance", label: "Yield variance", format: "percent", width: 80 },
          { key: "components", label: "Components", format: "number", width: 65 },
          { key: "flaggedComponents", label: "Flagged", format: "number", width: 55 },
          { key: "wastage", label: "Wastage", width: 115 },
          { key: "flags", label: "Variance flags", width: 150 },
        ],
        rows: runRows,
        totals: {
          date: "Total",
          plannedOutput: totalPlannedOutput,
          actualOutput: totalActualOutput,
          yieldVariance: aggregateYield,
        },
      },
      {
        key: "production-products",
        title: "Product summary",
        columns: [
          { key: "product", label: "Product", width: 180 },
          { key: "runs", label: "Runs", format: "number", width: 60 },
          { key: "plannedOutput", label: "Planned output", format: "number", width: 85 },
          { key: "actualOutput", label: "Actual output", format: "number", width: 85 },
          { key: "yieldVariance", label: "Yield variance", format: "percent", width: 85 },
          { key: "flaggedRuns", label: "Flagged runs", format: "number", width: 80 },
        ],
        rows: Array.from(productTotals.values())
          .map((row) => ({
            ...row,
            yieldVariance: row.plannedOutput > 0 ? Math.round(((row.actualOutput - row.plannedOutput) / row.plannedOutput) * 10000) / 100 : 0,
          }))
          .sort((a, b) => b.actualOutput - a.actualOutput),
        totals: { product: "Total", runs: runs.length, plannedOutput: totalPlannedOutput, actualOutput: totalActualOutput, yieldVariance: aggregateYield },
      },
      {
        key: "production-components",
        title: "Run component detail",
        description: "Per-run planned versus actual consumption from the BOM snapshot saved with each run.",
        columns: [
          { key: "date", label: "Run date", format: "date", width: 72 },
          { key: "product", label: "Product", width: 125 },
          { key: "item", label: "Component", width: 130 },
          { key: "category", label: "Category", width: 85 },
          { key: "unit", label: "Unit", width: 50 },
          { key: "planned", label: "Planned", format: "number", width: 65 },
          { key: "actual", label: "Actual", format: "number", width: 65 },
          { key: "variance", label: "Variance", format: "number", width: 70 },
          { key: "variancePct", label: "Variance %", format: "percent", width: 70 },
          { key: "flag", label: "Flag", width: 90 },
          { key: "reason", label: "Reason", width: 150 },
        ],
        rows: componentDetailRows,
      },
      {
        key: "production-component-summary",
        title: "Component consumption summary",
        columns: [
          { key: "item", label: "Component", width: 170 },
          { key: "category", label: "Category", width: 90 },
          { key: "unit", label: "Unit", width: 55 },
          { key: "runs", label: "Runs", format: "number", width: 55 },
          { key: "planned", label: "Planned", format: "number", width: 75 },
          { key: "actual", label: "Actual", format: "number", width: 75 },
          { key: "variance", label: "Variance", format: "number", width: 75 },
          { key: "variancePct", label: "Variance %", format: "percent", width: 75 },
          { key: "flagged", label: "Flagged lines", format: "number", width: 80 },
        ],
        rows: Array.from(componentTotals.values())
          .map((row) => ({
            ...row,
            runs: row.runs.size,
            variance: row.actual - row.planned,
            variancePct: row.planned > 0 ? Math.round(((row.actual - row.planned) / row.planned) * 10000) / 100 : 0,
          }))
          .sort((a, b) => a.item.localeCompare(b.item)),
      },
    ],
    notes: [
      "Only posted production runs are included. Cancelled runs remain in the audit trail and are excluded from this report.",
      "Planned component quantities come from the BOM snapshot saved on the run, so later BOM edits do not rewrite history.",
      "Yield variance is (actual output − planned output) ÷ planned output. Component variance uses each component's planned base quantity.",
    ],
  };
}

function ageingBucket(days: number) {
  if (days <= 30) return "0–30 days";
  if (days <= 60) return "31–60 days";
  if (days <= 90) return "61–90 days";
  return "90+ days";
}

async function paymentsReport(range: ReportRange, generatedAt: Date): Promise<ReportPayload> {
  const [invoices, payments] = await Promise.all([
    Invoice.find({ status: "active", ...dateFilter("invoiceDate", range) })
      .populate("customerId", "name gstin state")
      .sort({ invoiceDate: 1, invoiceNumber: 1 })
      .lean() as unknown as ReportInvoice[],
    Payment.find({ status: "active", ...dateFilter("paidAt", range) })
      .populate("invoiceId", "invoiceNumber")
      .populate("customerId", "name")
      .sort({ paidAt: 1 })
      .lean() as unknown as ReportPayment[],
  ]);

  const invoiceIds = invoices.map((invoice) => invoice._id);
  const paidRows = invoiceIds.length
    ? await Payment.aggregate([
      { $match: { invoiceId: { $in: invoiceIds }, status: "active" } },
      { $group: { _id: "$invoiceId", paid: { $sum: "$amountPaisa" } } },
    ]) as Array<{ _id: Types.ObjectId; paid: number }>
    : [];
  const paidByInvoice = new Map(paidRows.map((row) => [row._id.toString(), Number(row.paid ?? 0)]));

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const outstandingRows: Array<Record<string, string | number>> = [];
  const customerAgeing = new Map<string, {
    customer: string;
    invoices: number;
    current: number;
    days31to60: number;
    days61to90: number;
    days90plus: number;
    outstanding: number;
  }>();

  for (const invoice of invoices) {
    const paid = paidByInvoice.get(invoice._id.toString()) ?? 0;
    const outstanding = Math.max(Number(invoice.totalPaisa ?? 0) - paid, 0);
    if (outstanding <= 0) continue;
    const customer = invoice.customerId;
    const customerId = refId(customer) || "unregistered";
    const invoiceDate = new Date(invoice.invoiceDate);
    invoiceDate.setHours(0, 0, 0, 0);
    const ageDays = Math.max(0, Math.floor((today.getTime() - invoiceDate.getTime()) / 86400000));
    const bucket = ageingBucket(ageDays);
    const customerRow = customerAgeing.get(customerId) ?? {
      customer: customer?.name ?? "Customer",
      invoices: 0,
      current: 0,
      days31to60: 0,
      days61to90: 0,
      days90plus: 0,
      outstanding: 0,
    };
    customerRow.invoices += 1;
    customerRow.outstanding += outstanding;
    if (bucket === "0–30 days") customerRow.current += outstanding;
    else if (bucket === "31–60 days") customerRow.days31to60 += outstanding;
    else if (bucket === "61–90 days") customerRow.days61to90 += outstanding;
    else customerRow.days90plus += outstanding;
    customerAgeing.set(customerId, customerRow);

    outstandingRows.push({
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: dateValue(invoice.invoiceDate),
      customer: customer?.name ?? "Customer",
      total: Number(invoice.totalPaisa ?? 0),
      paid,
      outstanding,
      ageDays,
      bucket,
    });
  }

  const paymentRows = payments.map((payment) => ({
    paidAt: dateValue(payment.paidAt),
    customer: payment.customerId?.name ?? "Customer",
    invoice: payment.invoiceId?.invoiceNumber ?? "—",
    amount: Number(payment.amountPaisa ?? 0),
    method: statusOfPayment(payment.method),
    reference: payment.reference ?? "—",
  }));

  const outstandingTotal = total(outstandingRows.map((row) => Number(row.outstanding)));
  const overdue90 = total(outstandingRows.filter((row) => row.bucket === "90+ days").map((row) => Number(row.outstanding)));
  const collectionsTotal = total(paymentRows.map((row) => row.amount));

  return {
    ...reportBase("payments", range, generatedAt),
    summary: [
      { label: "Collections", value: collectionsTotal, format: "money", note: "Active payments in selected period" },
      { label: "Payment count", value: paymentRows.length, format: "number", note: "Collections posted in period" },
      { label: "Outstanding", value: outstandingTotal, format: "money", note: "Active invoices in range, net of all payments" },
      { label: "Overdue 90+ days", value: overdue90, format: "money", note: "Oldest outstanding bucket" },
    ],
    sections: [
      {
        key: "payment-collections",
        title: "Collections",
        description: "Active payments date-filtered by paid date.",
        columns: [
          { key: "paidAt", label: "Paid", format: "date", width: 75 },
          { key: "customer", label: "Customer", width: 160 },
          { key: "invoice", label: "Invoice", width: 100 },
          { key: "amount", label: "Amount", format: "money", width: 100 },
          { key: "method", label: "Method", width: 90 },
          { key: "reference", label: "Reference", width: 130 },
        ],
        rows: paymentRows,
        totals: { paidAt: "Total", amount: collectionsTotal },
      },
      {
        key: "payment-outstanding",
        title: "Outstanding invoices",
        description: "Active invoices in the invoice-date range with a positive balance after all active payments.",
        columns: [
          { key: "invoiceNumber", label: "Invoice", width: 90 },
          { key: "invoiceDate", label: "Invoice date", format: "date", width: 75 },
          { key: "customer", label: "Customer", width: 150 },
          { key: "total", label: "Invoice value", format: "money", width: 95 },
          { key: "paid", label: "Paid", format: "money", width: 85 },
          { key: "outstanding", label: "Outstanding", format: "money", width: 95 },
          { key: "ageDays", label: "Age (days)", format: "number", width: 65 },
          { key: "bucket", label: "Ageing bucket", width: 95 },
        ],
        rows: outstandingRows,
        totals: { invoiceNumber: "Total", outstanding: outstandingTotal },
      },
      {
        key: "payment-ageing",
        title: "Customer ageing",
        description: "Outstanding balance per customer, bucketed from invoice date to today.",
        columns: [
          { key: "customer", label: "Customer", width: 160 },
          { key: "invoices", label: "Invoices", format: "number", width: 65 },
          { key: "current", label: "0–30 days", format: "money", width: 90 },
          { key: "days31to60", label: "31–60 days", format: "money", width: 90 },
          { key: "days61to90", label: "61–90 days", format: "money", width: 90 },
          { key: "days90plus", label: "90+ days", format: "money", width: 90 },
          { key: "outstanding", label: "Total", format: "money", width: 100 },
        ],
        rows: Array.from(customerAgeing.values()).sort((a, b) => b.outstanding - a.outstanding),
        totals: {
          customer: "Total",
          invoices: total(Array.from(customerAgeing.values()).map((row) => row.invoices)),
          current: total(Array.from(customerAgeing.values()).map((row) => row.current)),
          days31to60: total(Array.from(customerAgeing.values()).map((row) => row.days31to60)),
          days61to90: total(Array.from(customerAgeing.values()).map((row) => row.days61to90)),
          days90plus: total(Array.from(customerAgeing.values()).map((row) => row.days90plus)),
          outstanding: outstandingTotal,
        },
      },
    ],
    notes: [
      "Collections are filtered by paid date. Outstanding invoices are active invoices in the invoice-date range, less every active payment against them, including payments outside the selected period.",
      "Ageing is calculated from the invoice date to today, not to the report's end date. 0–30 days is the current bucket; 90+ days is the oldest bucket.",
      "Cancelled invoices and cancelled payments are excluded. Credit notes and cancellations remain available in the audit trail.",
    ],
  };
}

export async function getReportPayload(key: ReportKey, range: ReportRange = {}): Promise<ReportPayload> {
  await connectDB();
  const generatedAt = new Date();
  switch (key) {
    case "sales":
      return salesReport(range, generatedAt);
    case "gst":
      return gstReport(range, generatedAt);
    case "purchases":
      return purchaseReport(range, generatedAt);
    case "stock":
      return stockReport(range, generatedAt);
    case "production":
      return productionReport(range, generatedAt);
    case "payments":
      return paymentsReport(range, generatedAt);
  }
}
