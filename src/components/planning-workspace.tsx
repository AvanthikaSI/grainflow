"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ClipboardList, Factory, RefreshCw } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount } from "@/src/lib/money";
import { formatDate } from "@/src/components/ui";

type DemandRow = {
  productId: string;
  productName: string;
  sku: string;
  baseUnit: string;
  orderedQty: number;
  dispatchedQty: number;
  openQty: number;
  onHandQty: number;
  shortfallQty: number;
  orderCount: number;
  bomVersion: number | null;
  batchOutputQty: number | null;
  suggestedBatches: number;
  hasBom: boolean;
};

type LowStockRow = {
  itemId: string;
  name: string;
  itemKind: string;
  baseUnit: string;
  closingBaseQty: number;
  reorderLevel: number;
  shortfallQty: number;
};

type PlanningSnapshot = {
  generatedAt: string;
  openOrderCount: number;
  summary: {
    openDemandQty: number;
    shortfallQty: number;
    suggestedBatches: number;
    lowStockCount: number;
  };
  demand: DemandRow[];
  lowStock: LowStockRow[];
};

export function PlanningWorkspace() {
  const [snapshot, setSnapshot] = useState<PlanningSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setSnapshot(await apiFetch<PlanningSnapshot>("/api/planning"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load planning data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">DEMAND &amp; MATERIAL PLANNING</p>
          <h1>Production planning</h1>
          <p>Undispatched demand from approved and invoiced orders, finished-goods shortfalls, suggested production batches, and reorder-level alerts.</p>
        </div>
        <button className="secondary-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> Refresh</button>
      </section>

      {error ? <p className="form-error">{error}</p> : null}

      <section className="metric-grid">
        <div className="metric-card"><span className="metric-icon"><ClipboardList size={16} /></span><p>Open orders</p><strong>{formatCount(snapshot?.openOrderCount ?? 0)}</strong><small>Approved or invoiced, awaiting dispatch</small></div>
        <div className="metric-card"><span className="metric-icon"><Factory size={16} /></span><p>Open demand</p><strong>{formatCount(snapshot?.summary.openDemandQty ?? 0)}</strong><small>After active partial dispatches</small></div>
        <div className="metric-card"><span className="metric-icon"><Factory size={16} /></span><p>Suggested batches</p><strong>{formatCount(snapshot?.summary.suggestedBatches ?? 0)}</strong><small>Using active BOM batch output</small></div>
        <div className="metric-card"><span className="metric-icon"><AlertTriangle size={16} /></span><p>Low-stock materials</p><strong>{formatCount(snapshot?.summary.lowStockCount ?? 0)}</strong><small>At or below reorder level</small></div>
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <div><p className="eyebrow">DEMAND</p><h2>Finished-goods requirements</h2></div>
          {snapshot ? <span className="soft-pill">Updated {formatDate(snapshot.generatedAt)}</span> : null}
        </div>
        {loading && !snapshot ? <div className="loading-state"><RefreshCw className="spin" size={16} /> Loading planning data…</div> : snapshot?.demand.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>PRODUCT</th><th>OPEN ORDERS</th><th>ORDERED</th><th>DISPATCHED</th><th>OPEN QTY</th><th>ON HAND</th><th>SHORTFALL</th><th>BOM</th><th>SUGGESTED RUNS</th></tr></thead>
              <tbody>
                {snapshot.demand.map((row) => (
                  <tr key={row.productId} className={row.shortfallQty > 0 ? "flagged-row" : ""}>
                    <td><strong>{row.productName}</strong><small className="mono">{row.sku || row.productId.slice(-8)}</small></td>
                    <td>{formatCount(row.orderCount)}</td>
                    <td>{formatCount(row.orderedQty)} {row.baseUnit}</td>
                    <td>{formatCount(row.dispatchedQty)} {row.baseUnit}</td>
                    <td>{formatCount(row.openQty)} {row.baseUnit}</td>
                    <td>{formatCount(row.onHandQty)} {row.baseUnit}</td>
                    <td><strong>{formatCount(row.shortfallQty)}</strong> {row.baseUnit}</td>
                    <td>{row.hasBom ? `v${row.bomVersion} · ${formatCount(row.batchOutputQty ?? 0)}/batch` : <span className="status-pill bad"><i />No BOM</span>}</td>
                    <td>{row.hasBom ? <span className="soft-pill">{formatCount(row.suggestedBatches)} batches</span> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><ClipboardList size={20} /></span><div><strong>No open demand</strong><p>Approved or invoiced orders with quantities still to dispatch will appear here.</p></div></div>}
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <div><p className="eyebrow">REORDER LEVELS</p><h2>Low-stock materials</h2></div>
          <span className="soft-pill"><AlertTriangle size={13} /> Purchase before the next run</span>
        </div>
        {snapshot?.lowStock.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>ITEM</th><th>KIND</th><th>ON HAND</th><th>REORDER LEVEL</th><th>SHORTFALL</th></tr></thead>
              <tbody>
                {snapshot.lowStock.map((row) => (
                  <tr key={row.itemId} className="flagged-row">
                    <td><strong>{row.name}</strong></td>
                    <td>{row.itemKind.replaceAll("_", " ")}</td>
                    <td>{formatCount(row.closingBaseQty)} {row.baseUnit}</td>
                    <td>{formatCount(row.reorderLevel)} {row.baseUnit}</td>
                    <td><strong>{formatCount(row.shortfallQty)} {row.baseUnit}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><Factory size={20} /></span><div><strong>Materials above reorder levels</strong><p>Low-stock inventory items will be listed here.</p></div></div>}
      </section>
    </div>
  );
}
