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
    <main className="page-wrap">
      <div className="page-heading">
        <div>
          <h1>Production planning</h1>
          <p className="subtitle">Undispatched demand from approved and invoiced orders, finished-goods shortfalls, suggested production batches, and reorder-level alerts.</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} className={loading ? "spin" : undefined} aria-hidden="true" /> {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {error ? <div className="inline-error" role="alert">{error}</div> : null}

      <section className="metrics-grid">
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon teal" aria-hidden="true"><ClipboardList size={17} /></span><span className="metric-label">Open orders</span></div>
          <div className="metric-value">{formatCount(snapshot?.openOrderCount ?? 0)}</div>
          <div className="metric-note">Approved or invoiced, awaiting dispatch</div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon purple" aria-hidden="true"><Factory size={17} /></span><span className="metric-label">Open demand</span></div>
          <div className="metric-value">{formatCount(snapshot?.summary.openDemandQty ?? 0)}</div>
          <div className="metric-note">After active partial dispatches</div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon orange" aria-hidden="true"><Factory size={17} /></span><span className="metric-label">Suggested batches</span></div>
          <div className="metric-value">{formatCount(snapshot?.summary.suggestedBatches ?? 0)}</div>
          <div className="metric-note">Using active BOM batch output</div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon red" aria-hidden="true"><AlertTriangle size={17} /></span><span className="metric-label">Low-stock materials</span></div>
          <div className="metric-value">{formatCount(snapshot?.summary.lowStockCount ?? 0)}</div>
          <div className="metric-note">At or below reorder level</div>
        </div>
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>Finished-goods requirements</h2>
          {snapshot ? <span className="soft-pill">Updated {formatDate(snapshot.generatedAt)}</span> : null}
        </div>
        {loading && !snapshot ? (
          <div className="loading-state"><RefreshCw className="spin" size={16} aria-hidden="true" /> Loading planning data…</div>
        ) : snapshot?.demand.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Product</th><th>Open orders</th><th>Ordered</th><th>Dispatched</th><th>Open qty</th><th>On hand</th><th>Shortfall</th><th>BOM</th><th>Suggested runs</th></tr></thead>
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
        ) : (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true"><ClipboardList size={20} /></span>
            <div><strong>No open demand</strong><p>Approved or invoiced orders with quantities still to dispatch will appear here.</p></div>
          </div>
        )}
      </section>

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>Low-stock materials</h2>
          <span className="soft-pill"><AlertTriangle size={13} aria-hidden="true" /> Purchase before the next run</span>
        </div>
        {snapshot?.lowStock.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Item</th><th>Kind</th><th>On hand</th><th>Reorder level</th><th>Shortfall</th></tr></thead>
              <tbody>
                {snapshot.lowStock.map((row) => (
                  <tr key={row.itemId} className="flagged-row">
                    <td><strong>{row.name}</strong></td>
                    <td className="capitalize">{row.itemKind.replaceAll("_", " ")}</td>
                    <td>{formatCount(row.closingBaseQty)} {row.baseUnit}</td>
                    <td>{formatCount(row.reorderLevel)} {row.baseUnit}</td>
                    <td><strong>{formatCount(row.shortfallQty)} {row.baseUnit}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true"><Factory size={20} /></span>
            <div><strong>Materials above reorder levels</strong><p>Low-stock inventory items will be listed here.</p></div>
          </div>
        )}
      </section>
    </main>
  );
}
