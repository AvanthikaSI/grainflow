"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Check, Boxes, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatSubPaisaRate } from "@/src/lib/costing";
import { formatCount } from "@/src/lib/money";
import { formatDate } from "@/src/components/ui";

type SummaryRow = {
  itemId: string;
  name: string;
  itemKind: string;
  baseUnit: string;
  openingBaseQty: number;
  incomingBaseQty: number;
  outgoingBaseQty: number;
  closingBaseQty: number;
  reorderLevel: number;
  low: boolean;
};

type LedgerRow = {
  _id: string;
  itemId: string;
  itemKind: string;
  direction: "in" | "out";
  qtyBase: number;
  ratePaisaPerBaseUnit: number;
  rateSubPaisaPerBaseUnit?: number;
  totalValuePaisa?: number;
  sourceType: string;
  sourceId: string;
  batchNumber?: string;
  expiryDate?: string;
  createdAt: string;
};

type BatchRow = {
  batchId: string;
  itemId: string;
  itemName: string;
  itemKind: string;
  baseUnit: string;
  batchNumber: string;
  expiryDate: string | null;
  receivedAt: string;
  incomingBaseQty: number;
  outgoingBaseQty: number;
  remainingBaseQty: number;
  daysToExpiry: number | null;
  expired: boolean;
};

const sourceTypes = ["opening_balance", "purchase", "production_issue", "production_output", "dispatch", "dispatch_return", "adjustment", "reversal"];
const stockTabs = [
  { key: "raw_material", label: "Raw materials" },
  { key: "packaging", label: "Packaging" },
  { key: "finished_good", label: "Finished goods" },
] as const;

type StockTab = (typeof stockTabs)[number]["key"];

type SourceLinkAccess = {
  canOpenPurchases: boolean;
  canOpenProduction: boolean;
  canOpenInvoices: boolean;
  ownedInvoiceIds: string[] | null;
};

function sourceHref(row: LedgerRow, access: SourceLinkAccess) {
  const id = encodeURIComponent(row.sourceId);
  if (row.sourceType === "purchase") {
    return access.canOpenPurchases ? { href: `/records/purchases?record=${id}`, label: "Purchase" } : null;
  }
  if (row.sourceType === "production_issue" || row.sourceType === "production_output") {
    return access.canOpenProduction ? { href: `/records/production-runs?record=${id}`, label: "Production run" } : null;
  }
  if (row.sourceType === "dispatch" || row.sourceType === "dispatch_return") {
    if (!access.canOpenInvoices) return null;
    if (access.ownedInvoiceIds !== null && !access.ownedInvoiceIds.includes(row.sourceId)) return null;
    return { href: `/records/invoices?record=${id}`, label: "Invoice" };
  }
  if (row.sourceType === "reversal") {
    return access.canOpenProduction ? { href: `/records/production-runs?record=${id}`, label: "Production reversal" } : null;
  }
  return null;
}

export function StockWorkspace({
  canReconcile,
  canOpenPurchases = true,
  canOpenProduction = true,
  canOpenInvoices = true,
  ownedInvoiceIds = null,
  initialFilters,
}: {
  canReconcile: boolean;
  canOpenPurchases?: boolean;
  canOpenProduction?: boolean;
  canOpenInvoices?: boolean;
  ownedInvoiceIds?: string[] | null;
  initialFilters?: { itemId?: string; sourceType?: string; sourceId?: string; entryId?: string };
}) {
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [itemId, setItemId] = useState(initialFilters?.itemId ?? "");
  const [sourceType, setSourceType] = useState(initialFilters?.sourceType ?? "");
  const [sourceId, setSourceId] = useState(initialFilters?.sourceId ?? "");
  const [entryId, setEntryId] = useState(initialFilters?.entryId ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tab, setTab] = useState<StockTab>("raw_material");
  const [balance, setBalance] = useState<{ incoming: number; outgoing: number; closing: number } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const period = new URLSearchParams();
      if (from) {
        const start = new Date(from);
        start.setHours(0, 0, 0, 0);
        period.set("from", start.toISOString());
      }
      if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        period.set("to", end.toISOString());
      }
      const ledgerQuery = new URLSearchParams(period);
      if (itemId) ledgerQuery.set("itemId", itemId);
      if (sourceType) ledgerQuery.set("sourceType", sourceType);
      if (sourceId) ledgerQuery.set("sourceId", sourceId);
      if (entryId) ledgerQuery.set("entryId", entryId);

      const [summaryResult, ledgerResult, batchResult] = await Promise.all([
        apiFetch<SummaryRow[]>(`/api/stock/summary${period.toString() ? `?${period.toString()}` : ""}`),
        apiFetch<{ data: LedgerRow[]; balance: typeof balance }>(`/api/stock/ledger?${ledgerQuery.toString()}`),
        apiFetch<BatchRow[]>("/api/stock/batches"),
      ]);
      setSummary(summaryResult);
      setLedger(ledgerResult.data);
      setBatches(batchResult);
      setBalance(ledgerResult.balance);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load stock data");
    } finally {
      setLoading(false);
    }
  }, [entryId, from, itemId, sourceId, sourceType, to]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setItemId(initialFilters?.itemId ?? "");
    setSourceType(initialFilters?.sourceType ?? "");
    setSourceId(initialFilters?.sourceId ?? "");
    setEntryId(initialFilters?.entryId ?? "");
  }, [initialFilters?.entryId, initialFilters?.itemId, initialFilters?.sourceId, initialFilters?.sourceType]);

  const reconcile = async () => {
    setError("");
    try {
      const result = await apiFetch<{ rebuiltItems: number; mismatches: unknown[] }>("/api/stock/reconcile", { method: "POST" });
      setMessage(`${result.rebuiltItems} balances rebuilt with ${result.mismatches.length} mismatches`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Reconciliation failed");
    }
  };

  const clearSourceFilter = () => {
    setSourceId("");
    setEntryId("");
  };

  const visibleSummary = summary.filter((row) => row.itemKind === tab);

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <h1>Inventory control</h1>
          <p className="subtitle">Every balance is derived from immutable ledger entries linked to a source document.</p>
        </div>
        <div className="heading-actions">
          {canReconcile ? <button type="button" className="secondary-button" onClick={() => void reconcile()}><ShieldCheck size={16} aria-hidden="true" /> Reconcile balances</button> : null}
          <button type="button" className="primary-button" onClick={() => void load()}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
        </div>
      </div>

      {error ? <div className="inline-error" role="alert">{error}</div> : null}
      {message ? <div className="inline-success" role="status" aria-live="polite"><Check size={15} aria-hidden="true" /> {message}</div> : null}
      {sourceId || entryId ? (
        <div className="inline-success" role="status" aria-live="polite">
          <Check size={15} aria-hidden="true" /> Showing ledger movements for source <span className="mono">{sourceId ? sourceId.slice(-8) : entryId?.slice(-8)}</span>
          <button type="button" onClick={clearSourceFilter}>Clear source filter</button>
        </div>
      ) : null}

      <div className="stock-overview-grid">
        <div className="summary-tile"><span className="summary-tile-label">Incoming</span><strong>{formatCount(summary.reduce((total, row) => total + row.incomingBaseQty, 0))}</strong><small>Base units received in this period</small></div>
        <div className="summary-tile"><span className="summary-tile-label">Outgoing</span><strong>{formatCount(summary.reduce((total, row) => total + row.outgoingBaseQty, 0))}</strong><small>Base units issued in this period</small></div>
        <div className="summary-tile"><span className="summary-tile-label">Low stock</span><strong>{formatCount(summary.filter((row) => row.low).length)}</strong><small>Items below reorder level</small></div>
      </div>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>Stock summary</h2>
          <div className="filter-row">
            <input className="text-control" type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Period from" />
            <input className="text-control" type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Period to" />
          </div>
        </div>
        <div className="stock-tabs" role="tablist" aria-label="Stock category">
          {stockTabs.map((stockTab) => (
            <button key={stockTab.key} type="button" role="tab" aria-selected={tab === stockTab.key} className={`stock-tab ${tab === stockTab.key ? "active" : ""}`} onClick={() => setTab(stockTab.key)}>
              {stockTab.label}
              <span>{summary.filter((row) => row.itemKind === stockTab.key).length}</span>
            </button>
          ))}
        </div>
        {visibleSummary.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Type</th><th>Opening</th><th>In</th><th>Out</th><th>Closing</th><th>Reorder</th><th><span className="sr-only">Filter</span></th></tr></thead>
              <tbody>
                {visibleSummary.map((row) => (
                  <tr key={row.itemId}>
                    <td><strong>{row.name}</strong><small>{row.itemId.slice(-8)}</small></td>
                    <td className="capitalize">{row.itemKind.replaceAll("_", " ")}</td>
                    <td>{formatCount(row.openingBaseQty)}</td>
                    <td>{formatCount(row.incomingBaseQty)}</td>
                    <td>{formatCount(row.outgoingBaseQty)}</td>
                    <td><strong>{formatCount(row.closingBaseQty)} {row.baseUnit}</strong></td>
                    <td>{row.reorderLevel ? formatCount(row.reorderLevel) : "—"}</td>
                    <td><button type="button" className="row-action" onClick={() => setItemId(row.itemId)}>Filter <Boxes size={13} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><Boxes size={20} /></span><div><strong>No {stockTabs.find((stockTab) => stockTab.key === tab)?.label.toLowerCase()} entries</strong><p>Post a purchase, production output, or dispatch to build this section.</p></div></div>}
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>Stock by batch</h2>
          <span className="soft-pill">{batches.filter((batch) => batch.remainingBaseQty > 0).length} batches with stock</span>
        </div>
        {batches.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Batch</th><th>Expiry</th><th>Received</th><th>In</th><th>Out</th><th>Remaining</th><th>Status</th></tr></thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.batchId} className={batch.expired && batch.remainingBaseQty > 0 ? "flagged-row" : ""}>
                    <td><strong>{batch.itemName}</strong><small className="capitalize">{batch.itemKind.replaceAll("_", " ")}</small></td>
                    <td className="mono">{batch.batchNumber}</td>
                    <td>{batch.expiryDate ? formatDate(batch.expiryDate) : "—"}{batch.daysToExpiry !== null ? <small>{batch.daysToExpiry < 0 ? `${Math.abs(batch.daysToExpiry)} days overdue` : `${batch.daysToExpiry} days left`}</small> : null}</td>
                    <td>{formatDate(batch.receivedAt)}</td>
                    <td>{formatCount(batch.incomingBaseQty)}</td>
                    <td>{formatCount(batch.outgoingBaseQty)}</td>
                    <td><strong>{formatCount(batch.remainingBaseQty)} {batch.baseUnit}</strong></td>
                    <td>{batch.expired && batch.remainingBaseQty > 0 ? <span className="status-pill bad"><i />Expired</span> : batch.remainingBaseQty > 0 ? <span className="status-pill good"><i />Available</span> : <span className="status-pill neutral"><i />Consumed</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><Boxes size={20} /></span><div><strong>No batch-tracked stock</strong><p>Add a batch number and expiry date when posting a purchase or production output.</p></div></div>}
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>Ledger entries {balance ? `· closing ${formatCount(balance.closing)}` : ""}</h2>
          <div className="filter-row">
            <select className="select-control" aria-label="Filter by item" value={itemId} onChange={(event) => setItemId(event.target.value)}>
              <option value="">All items</option>
              {summary.map((row) => <option key={row.itemId} value={row.itemId}>{row.name}</option>)}
            </select>
            <select className="select-control" aria-label="Filter by source type" value={sourceType} onChange={(event) => setSourceType(event.target.value)}>
              <option value="">All sources</option>
              {sourceTypes.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}
            </select>
            <input className="text-control" type="date" aria-label="Ledger from date" value={from} onChange={(event) => setFrom(event.target.value)} />
            <input className="text-control" type="date" aria-label="Ledger to date" value={to} onChange={(event) => setTo(event.target.value)} />
            <button type="button" className="icon-button" onClick={() => void load()} aria-label="Search ledger entries"><Search size={16} aria-hidden="true" /></button>
          </div>
        </div>
        {loading ? <div className="loading-state">Loading ledger…</div> : ledger.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Item</th><th>Batch</th><th>Direction</th><th>Quantity</th><th>Rate</th><th>Source</th><th>Reference</th></tr></thead>
              <tbody>
                {ledger.map((row) => {
                  const source = sourceHref(row, { canOpenPurchases, canOpenProduction, canOpenInvoices, ownedInvoiceIds });
                  return (
                    <tr key={row._id}>
                      <td>{formatDate(row.createdAt)}</td>
                      <td>{summary.find((item) => item.itemId === row.itemId)?.name ?? row.itemId.slice(-8)}</td>
                      <td>{row.batchNumber ? <span className="mono">{row.batchNumber}{row.expiryDate ? <small>Exp {formatDate(row.expiryDate)}</small> : null}</span> : "—"}</td>
                      <td><span className={`direction ${row.direction}`}>{row.direction === "in" ? "In" : "Out"}</span></td>
                      <td>{formatCount(row.qtyBase)}</td>
                      <td>{formatSubPaisaRate(row.ratePaisaPerBaseUnit, row.rateSubPaisaPerBaseUnit)}</td>
                      <td className="capitalize">{row.sourceType.replaceAll("_", " ")}</td>
                      <td>
                        {source ? (
                          <Link className="source-link mono" href={source.href} title={`Open ${source.label}`}>{row.sourceId.slice(-8)}</Link>
                        ) : <span className="mono muted">{row.sourceId.slice(-8)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><ShieldCheck size={20} /></span><div><strong>No matching entries</strong><p>Adjust the filters or post a new stock movement.</p></div></div>}
      </section>
    </main>
  );
}
