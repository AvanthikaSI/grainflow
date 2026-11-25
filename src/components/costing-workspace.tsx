"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Calculator, Coins, FileSpreadsheet, FileText, Filter, RefreshCw, Scale, TrendingDown, TrendingUp } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount, formatPaisa } from "@/src/lib/money";
import { formatDate } from "@/src/components/ui";

type ProductOption = { _id: string; name: string; sku?: string };

type CostingRun = {
  _id: string;
  runDate: string;
  productId: string;
  productName: string;
  sku: string;
  plannedOutputQty: number;
  actualOutputQty: number;
  yieldVariancePct: number;
  rawMaterialCostPaisa: number;
  packagingCostPaisa: number;
  labourPaisa: number;
  powerPaisa: number;
  gasPaisa: number;
  otherOverheadPaisa: number;
  overheadPaisa: number;
  totalCostPaisa: number;
  costPerPacketPaisa: number;
  sellingPricePaisa: number;
  marginPaisa: number;
  marginPct: number;
};

type ProductSummary = {
  productId: string;
  productName: string;
  sku: string;
  sellingPricePaisa: number;
  runCount: number;
  outputQty: number;
  rawMaterialCostPaisa: number;
  packagingCostPaisa: number;
  labourPaisa: number;
  powerPaisa: number;
  gasPaisa: number;
  otherOverheadPaisa: number;
  overheadPaisa: number;
  totalCostPaisa: number;
  costPerPacketPaisa: number;
  marginPaisa: number;
  marginPct: number;
};

type CostingTotals = {
  runCount: number;
  outputQty: number;
  rawMaterialCostPaisa: number;
  packagingCostPaisa: number;
  labourPaisa: number;
  powerPaisa: number;
  gasPaisa: number;
  otherOverheadPaisa: number;
  overheadPaisa: number;
  totalCostPaisa: number;
  costPerPacketPaisa: number;
  sellingPricePaisa: number;
  marginPaisa: number;
  marginPct: number;
};

type CostingMethod = {
  valuation: string;
  posting: string;
  overheads: string;
  costFormula: string;
  marginFormula: string;
};

type CostingReport = {
  runs: CostingRun[];
  products: ProductSummary[];
  totals: CostingTotals;
  method: CostingMethod;
};

type Filters = { from: string; to: string; productId: string };

const emptyFilters: Filters = { from: "", to: "", productId: "" };

function marginClass(value: number) {
  return value < 0 ? "margin-negative" : "margin-positive";
}

function percent(value: number) {
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

export function CostingWorkspace() {
  const [report, setReport] = useState<CostingReport | null>(null);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [productId, setProductId] = useState("");
  const [appliedFilters, setAppliedFilters] = useState<Filters>(emptyFilters);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadReport = useCallback(async (filters: Filters) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      if (filters.productId) params.set("productId", filters.productId);
      const query = params.toString();
      setReport(await apiFetch<CostingReport>(`/api/costing${query ? `?${query}` : ""}`));
      setAppliedFilters(filters);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load the costing report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(emptyFilters);
    apiFetch<{ data: ProductOption[] }>("/api/products?limit=200&sort=name:asc")
      .then((result) => setProducts(result.data))
      .catch((caught) => setError((current) => current || (caught instanceof Error ? caught.message : "Unable to load products")));
  }, [loadReport]);

  const applyFilters = () => {
    if (from && to && from > to) {
      setError("The from date must not be after the to date");
      return;
    }
    setMessage("");
    void loadReport({ from, to, productId });
  };

  const clearFilters = () => {
    setFrom("");
    setTo("");
    setProductId("");
    setMessage("");
    setError("");
    void loadReport(emptyFilters);
  };

  const refresh = () => {
    setMessage("Costing report refreshed from posted runs and overhead entries");
    void loadReport({ from, to, productId });
  };

  const totals = report?.totals;
  const method = report?.method;
  const exportHref = (format: "csv" | "xlsx" | "pdf") => {
    const params = new URLSearchParams({ format });
    if (appliedFilters.from) params.set("from", appliedFilters.from);
    if (appliedFilters.to) params.set("to", appliedFilters.to);
    if (appliedFilters.productId) params.set("productId", appliedFilters.productId);
    return `/api/costing/export?${params.toString()}`;
  };

  return (
    <main className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">COSTING ENGINE</p>
          <h1>Cost and margin by run</h1>
          <p className="subtitle">Weighted-average material cost, direct run overheads, cost per packet and margin, calculated from posted production data.</p>
        </div>
        <div className="heading-actions">
          <button className="secondary-button" onClick={refresh} disabled={loading}><RefreshCw size={16} /> Refresh</button>
          {report ? (
            <>
              <a className="secondary-button" href={exportHref("csv")} download><FileText size={16} /> CSV</a>
              <a className="secondary-button" href={exportHref("xlsx")} download><FileSpreadsheet size={16} /> Excel</a>
              <a className="secondary-button" href={exportHref("pdf")} download><FileText size={16} /> PDF</a>
            </>
          ) : null}
        </div>
      </div>

      {error ? <div className="inline-error">{error}</div> : null}
      {message ? <div className="inline-success"><Calculator size={15} /> {message}</div> : null}

      <section className="panel form-panel costing-filter-panel">
        <div className="panel-header">
          <div><p className="eyebrow">REPORT FILTERS</p><h2>Posted production runs</h2></div>
          <span className="soft-pill"><Filter size={13} /> Live ledger data</span>
        </div>
        <div className="form-grid costing-filters">
          <div className="field">
            <label>From date</label>
            <input className="text-control" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="field">
            <label>To date</label>
            <input className="text-control" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
          <div className="field">
            <label>Product</label>
            <select className="select-control" value={productId} onChange={(event) => setProductId(event.target.value)}>
              <option value="">All products</option>
              {products.map((product) => <option key={product._id} value={product._id}>{product.name}</option>)}
            </select>
          </div>
          <div className="costing-filter-actions">
            <button className="secondary-button" onClick={clearFilters}>Clear</button>
            <button className="primary-button" onClick={applyFilters} disabled={loading}>{loading ? "Loading…" : "Apply filters"}</button>
          </div>
        </div>
      </section>

      <div className="costing-summary-grid">
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon teal"><Calculator size={18} /></span></div>
          <p className="eyebrow">POSTED OUTPUT</p>
          <div className="metric-value">{formatCount(totals?.outputQty ?? 0)}</div>
          <div className="metric-note">{formatCount(totals?.runCount ?? 0)} runs in scope</div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon purple"><Scale size={18} /></span></div>
          <p className="eyebrow">TOTAL RUN COST</p>
          <div className="metric-value">{formatPaisa(totals?.totalCostPaisa ?? 0)}</div>
          <div className="metric-note">Material, packaging and overheads</div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon orange"><Coins size={18} /></span></div>
          <p className="eyebrow">COST / PACKET</p>
          <div className="metric-value">{formatPaisa(totals?.costPerPacketPaisa ?? 0)}</div>
          <div className="metric-note">Weighted across posted output</div>
        </div>
        <div className="metric-card">
          <div className="metric-top"><span className="metric-icon red"><TrendingUp size={18} /></span></div>
          <p className="eyebrow">WEIGHTED SELLING PRICE</p>
          <div className="metric-value">{formatPaisa(totals?.sellingPricePaisa ?? 0)}</div>
          <div className="metric-note">Current product master prices</div>
        </div>
        <div className="metric-card">
          <div className="metric-top">
            <span className={`metric-icon ${(totals?.marginPaisa ?? 0) < 0 ? "red" : "teal"}`}>
              {(totals?.marginPaisa ?? 0) < 0 ? <TrendingDown size={18} /> : <TrendingUp size={18} />}
            </span>
          </div>
          <p className="eyebrow">MARGIN / PACKET</p>
          <div className={`metric-value ${marginClass(totals?.marginPaisa ?? 0)}`}>{formatPaisa(totals?.marginPaisa ?? 0)}</div>
          <div className="metric-note">{percent(totals?.marginPct ?? 0)} of selling price</div>
        </div>
      </div>

      <section className="panel table-panel costing-product-panel">
        <div className="table-toolbar">
          <div><p className="eyebrow">PRODUCT SUMMARY</p><h2>{loading ? "Loading…" : `${formatCount(report?.products.length ?? 0)} products with posted runs`}</h2></div>
          <span className="soft-pill">WAC valuation</span>
        </div>
        {loading && !report ? <div className="loading-state">Loading costing report…</div> : report?.products.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>PRODUCT</th><th>SELLING</th><th>RUNS</th><th>OUTPUT</th><th>MATERIAL</th><th>PACKAGING</th><th>OVERHEADS</th><th>COST / PACKET</th><th>MARGIN / PACKET</th></tr></thead>
              <tbody>
                {report.products.map((product) => (
                  <tr key={product.productId || product.productName}>
                    <td><strong>{product.productName}</strong><small className="mono">{product.sku || product.productId.slice(-8)}</small></td>
                    <td>{formatPaisa(product.sellingPricePaisa)}</td>
                    <td>{formatCount(product.runCount)}</td>
                    <td>{formatCount(product.outputQty)}</td>
                    <td>{formatPaisa(product.rawMaterialCostPaisa)}</td>
                    <td>{formatPaisa(product.packagingCostPaisa)}</td>
                    <td>{formatPaisa(product.overheadPaisa)}</td>
                    <td><strong>{formatPaisa(product.costPerPacketPaisa)}</strong></td>
                    <td>
                      <span className={`cost-margin-pill ${marginClass(product.marginPaisa)}`}>
                        {formatPaisa(product.marginPaisa)} <small>{percent(product.marginPct)}</small>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><Calculator size={20} /></span><div><strong>No posted runs in this range</strong><p>Post a production run with issued components and direct overheads to build costing history.</p></div></div>}
      </section>

      <section className="panel table-panel costing-run-panel">
        <div className="table-toolbar">
          <div><p className="eyebrow">RUN COST LEDGER</p><h2>{loading ? "Loading…" : `${formatCount(report?.runs.length ?? 0)} posted runs`}</h2></div>
          <span className="soft-pill">Snapshot at posting</span>
        </div>
        {report?.runs.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>DATE</th><th>PRODUCT</th><th>OUTPUT</th><th>MATERIAL</th><th>PACKAGING</th><th>LABOUR</th><th>POWER</th><th>GAS</th><th>OTHER</th><th>TOTAL COST</th><th>COST / PACKET</th><th>MARGIN</th></tr></thead>
              <tbody>
                {report.runs.map((run) => (
                  <tr key={run._id}>
                    <td><Link className="source-link" href={`/records/production-runs?record=${encodeURIComponent(run._id)}`}>{formatDate(run.runDate)}</Link><small className="mono">{run._id.slice(-8)}</small></td>
                    <td><strong>{run.productName}</strong><small>yield {run.yieldVariancePct > 0 ? "+" : ""}{run.yieldVariancePct}%</small></td>
                    <td>{formatCount(run.actualOutputQty)}</td>
                    <td>{formatPaisa(run.rawMaterialCostPaisa)}</td>
                    <td>{formatPaisa(run.packagingCostPaisa)}</td>
                    <td>{formatPaisa(run.labourPaisa)}</td>
                    <td>{formatPaisa(run.powerPaisa)}</td>
                    <td>{formatPaisa(run.gasPaisa)}</td>
                    <td>{formatPaisa(run.otherOverheadPaisa)}</td>
                    <td>{formatPaisa(run.totalCostPaisa)}</td>
                    <td><strong>{formatPaisa(run.costPerPacketPaisa)}</strong><small>selling {formatPaisa(run.sellingPricePaisa)}</small></td>
                    <td><span className={`cost-margin-pill ${marginClass(run.marginPaisa)}`}>{formatPaisa(run.marginPaisa)} <small>{percent(run.marginPct)}</small></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon"><Scale size={20} /></span><div><strong>No run costs</strong><p>Costing appears once a production run is posted with the active BOM.</p></div></div>}
      </section>

      <section className="panel costing-method-panel">
        <div className="panel-header">
          <div><p className="eyebrow">METHOD AND RULES</p><h2>How these numbers are calculated</h2></div>
          <span className="soft-pill"><Scale size={13} /> Auditable snapshot</span>
        </div>
        {method ? (
          <div className="costing-method-grid">
            <div><span className="eyebrow">VALUATION</span><p>{method.valuation}</p></div>
            <div><span className="eyebrow">POSTING SNAPSHOT</span><p>{method.posting}</p></div>
            <div><span className="eyebrow">OVERHEAD ALLOCATION</span><p>{method.overheads}</p></div>
            <div><span className="eyebrow">FORMULAS</span><p>{method.costFormula}</p><p>{method.marginFormula}</p></div>
          </div>
        ) : <div className="loading-state">Loading costing method…</div>}
      </section>
    </main>
  );
}
