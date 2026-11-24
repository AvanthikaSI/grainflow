"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Boxes, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount } from "@/src/lib/money";
import { formatDate } from "@/src/components/ui";

type SummaryRow = {
  itemId: string;
  name: string;
  itemKind: string;
  baseUnit: string;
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
  sourceType: string;
  sourceId: string;
  createdAt: string;
};

const sourceTypes = ["opening_balance", "purchase", "production_issue", "production_output", "dispatch", "dispatch_return", "adjustment", "reversal"];

export function StockWorkspace({ canReconcile }: { canReconcile: boolean }) {
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [itemId, setItemId] = useState("");
  const [sourceType, setSourceType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [balance, setBalance] = useState<{ incoming: number; outgoing: number; closing: number } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (itemId) query.set("itemId", itemId);
      if (sourceType) query.set("sourceType", sourceType);
      if (from) query.set("from", new Date(from).toISOString());
      if (to) query.set("to", new Date(to).toISOString());
      const [summaryResult, ledgerResult] = await Promise.all([
        apiFetch<SummaryRow[]>("/api/stock/summary"),
        apiFetch<{ data: LedgerRow[]; balance: typeof balance }>(`/api/stock/ledger?${query.toString()}`),
      ]);
      setSummary(summaryResult);
      setLedger(ledgerResult.data);
      setBalance(ledgerResult.balance);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load stock data");
    } finally {
      setLoading(false);
    }
  }, [from, itemId, sourceType, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const reconcile = async () => {
    setError("");
    try {
      const result = await apiFetch<{ rebuiltItems: number; mismatches: unknown[] }>("/api/stock/reconcile", { method: "POST" });
      setMessage(`${result.rebuiltItems} balances rebuilt with ${result.mismatches.length} mismatches`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Reconciliation failed");
    }
  };

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <p className="eyebrow">STOCK LEDGER</p>
          <h1>Inventory control</h1>
          <p className="subtitle">Every balance is derived from immutable ledger entries with a source document.</p>
        </div>
        <div className="heading-actions">
          {canReconcile ? <button className="secondary-button" onClick={() => void reconcile()}><ShieldCheck size={16} /> Reconcile balances</button> : null}
          <button className="primary-button" onClick={() => void load()}><RefreshCw size={16} /> Refresh</button>
        </div>
      </div>

      {error ? <div className="inline-error">{error}</div> : null}
      {message ? <div className="inline-success"><Check size={15} /> {message}</div> : null}

      <div className="stock-overview-grid">
        <div className="panel summary-tile"><span className="eyebrow">INCOMING</span><strong>{formatCount(summary.reduce((total, row) => total + row.incomingBaseQty, 0))}</strong><small>Base units received</small></div>
        <div className="panel summary-tile"><span className="eyebrow">OUTGOING</span><strong>{formatCount(summary.reduce((total, row) => total + row.outgoingBaseQty, 0))}</strong><small>Base units issued</small></div>
        <div className="panel summary-tile"><span className="eyebrow">LOW STOCK</span><strong>{formatCount(summary.filter((row) => row.low).length)}</strong><small>Items below reorder level</small></div>
      </div>

      <section className="panel table-panel">
        <div className="table-toolbar"><div><p className="eyebrow">CURRENT BALANCES</p><h2>Stock summary</h2></div></div>
        {summary.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>ITEM</th><th>TYPE</th><th>IN</th><th>OUT</th><th>CLOSING</th><th>REORDER</th><th /></tr></thead>
              <tbody>
                {summary.map((row) => (
                  <tr key={row.itemId}>
                    <td><strong>{row.name}</strong><small>{row.itemId.slice(-8)}</small></td>
                    <td className="capitalize">{row.itemKind.replaceAll("_", " ")}</td>
                    <td>{formatCount(row.incomingBaseQty)}</td>
                    <td>{formatCount(row.outgoingBaseQty)}</td>
                    <td><strong>{formatCount(row.closingBaseQty)} {row.baseUnit}</strong></td>
                    <td>{row.reorderLevel ? formatCount(row.reorderLevel) : "—"}</td>
                    <td><button className="row-action" onClick={() => setItemId(row.itemId)}>Filter <Boxes size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><Boxes size={20} /></span><div><strong>No ledger entries</strong><p>Post a purchase or production run to create balances.</p></div></div>}
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <div><p className="eyebrow">TRACEABILITY</p><h2>Ledger entries {balance ? `· closing ${formatCount(balance.closing)}` : ""}</h2></div>
          <div className="filter-row">
            <select className="select-control" value={itemId} onChange={(event) => setItemId(event.target.value)}>
              <option value="">All items</option>
              {summary.map((row) => <option key={row.itemId} value={row.itemId}>{row.name}</option>)}
            </select>
            <select className="select-control" value={sourceType} onChange={(event) => setSourceType(event.target.value)}>
              <option value="">All sources</option>
              {sourceTypes.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}
            </select>
            <input className="text-control" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            <input className="text-control" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            <button className="icon-button" onClick={() => void load()} aria-label="Search"><Search size={16} /></button>
          </div>
        </div>
        {loading ? <div className="loading-state">Loading ledger…</div> : ledger.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>DATE</th><th>ITEM</th><th>DIRECTION</th><th>QUANTITY</th><th>RATE</th><th>SOURCE</th><th>REFERENCE</th></tr></thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row._id}>
                    <td>{formatDate(row.createdAt)}</td>
                    <td>{summary.find((item) => item.itemId === row.itemId)?.name ?? row.itemId.slice(-8)}</td>
                    <td><span className={`direction ${row.direction}`}>{row.direction === "in" ? "In" : "Out"}</span></td>
                    <td>{formatCount(row.qtyBase)}</td>
                    <td>{row.ratePaisaPerBaseUnit ? `₹${(row.ratePaisaPerBaseUnit / 100).toFixed(2)}` : "—"}</td>
                    <td className="capitalize">{row.sourceType.replaceAll("_", " ")}</td>
                    <td><span className="mono">{row.sourceId.slice(-8)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><ShieldCheck size={20} /></span><div><strong>No matching entries</strong><p>Adjust the filters or post a new stock movement.</p></div></div>}
      </section>
    </main>
  );
}
