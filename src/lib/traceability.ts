import { Types } from "mongoose";
import { InventoryItem, Invoice, Product, Purchase, ProductionRun, StockLedgerEntry } from "@/src/models";

export type LedgerSourceType =
  | "opening_balance"
  | "purchase"
  | "production_issue"
  | "production_output"
  | "dispatch"
  | "dispatch_return"
  | "adjustment"
  | "reversal";

export type ResolvedLedgerSource = {
  sourceType: LedgerSourceType;
  sourceId: string;
  collection: string;
  documentId: string;
};

export type LedgerTraceabilityResult = {
  entryId: string;
  itemId: string;
  source: ResolvedLedgerSource | null;
  itemFound: boolean;
  error?: string;
};

const sourceCollections: Partial<Record<LedgerSourceType, string>> = {
  purchase: "purchases",
  production_issue: "production-runs",
  production_output: "production-runs",
  dispatch: "invoices",
  dispatch_return: "invoices",
  reversal: "production-runs",
};

function validId(value: unknown) {
  return typeof value === "string" && Types.ObjectId.isValid(value);
}

export async function resolveLedgerSource(sourceType: string, sourceId: string): Promise<ResolvedLedgerSource | null> {
  if (!validId(sourceId)) return null;

  if (sourceType === "opening_balance" || sourceType === "adjustment") {
    const [item, product] = await Promise.all([
      InventoryItem.findById(sourceId).select("_id").lean(),
      Product.findById(sourceId).select("_id").lean(),
    ]);
    const documentId = item?._id?.toString() ?? product?._id?.toString() ?? null;
    if (!documentId) return null;
    return {
      sourceType,
      sourceId,
      collection: item ? "inventory-items" : "products",
      documentId,
    };
  }

  const collection = sourceCollections[sourceType as LedgerSourceType];
  if (!collection) return null;

  let documentId: string | null = null;
  if (collection === "purchases") {
    const document = await Purchase.findById(sourceId).select("_id").lean();
    documentId = document?._id?.toString() ?? null;
  } else if (collection === "production-runs") {
    const document = await ProductionRun.findById(sourceId).select("_id").lean();
    documentId = document?._id?.toString() ?? null;
  } else if (collection === "invoices") {
    const document = await Invoice.findById(sourceId).select("_id").lean();
    documentId = document?._id?.toString() ?? null;
  }

  if (!documentId) return null;
  return {
    sourceType: sourceType as LedgerSourceType,
    sourceId,
    collection,
    documentId,
  };
}

export async function verifyLedgerEntryTraceability(entry: {
  _id: { toString(): string };
  itemId: { toString(): string };
  sourceType: string;
  sourceId: { toString(): string };
}): Promise<LedgerTraceabilityResult> {
  const entryId = entry._id.toString();
  const itemId = entry.itemId.toString();
  const sourceId = entry.sourceId.toString();
  try {
    const [source, product, inventory] = await Promise.all([
      resolveLedgerSource(entry.sourceType, sourceId),
      Product.findById(itemId).select("_id").lean(),
      InventoryItem.findById(itemId).select("_id").lean(),
    ]);
    const itemFound = Boolean(product || inventory);
    const itemSourced = entry.sourceType === "opening_balance" || entry.sourceType === "adjustment";
    const sourceMatchesItem = !itemSourced || source?.documentId === itemId;
    return {
      entryId,
      itemId,
      source,
      itemFound,
      error: !source
        ? `Unresolved ${entry.sourceType} source ${sourceId}`
        : !sourceMatchesItem
          ? `Opening/adjustment source ${sourceId} does not match ledger item ${itemId}`
          : !itemFound
            ? `Unresolved stock item ${itemId}`
            : undefined,
    };
  } catch (error) {
    return {
      entryId,
      itemId,
      source: null,
      itemFound: false,
      error: error instanceof Error ? error.message : "Traceability lookup failed",
    };
  }
}

export async function verifyAllLedgerTraceability() {
  const entries = await StockLedgerEntry.find().select("_id itemId sourceType sourceId").lean();
  const results: LedgerTraceabilityResult[] = [];
  for (const entry of entries) {
    results.push(await verifyLedgerEntryTraceability(entry as never));
  }
  return {
    checked: results.length,
    failed: results.filter((result) => result.error),
  };
}
