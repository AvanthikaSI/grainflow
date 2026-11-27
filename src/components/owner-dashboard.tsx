import Link from "next/link";
import {
  BarChart3, Boxes, CalendarDays, ChevronRight, ClipboardList, Factory,
  ReceiptText, ShieldCheck, ShoppingCart, TriangleAlert, WalletCards,
} from "lucide-react";
import { formatCount, formatPaisa } from "@/src/lib/money";
import { isDatabaseConfigured } from "@/src/lib/db";
import { getOwnerDashboardSnapshot, type OwnerDashboardSnapshot, type OwnerStockRow } from "@/src/services/dashboard.service";
import { formatDate, StatusPill } from "@/src/components/ui";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function timeLabel(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" }).format(date);
}

function StockList({ items, empty }: { items: OwnerStockRow[]; empty: string }) {
  if (!items.length) {
    return <div className="owner-widget-empty"><Boxes size={17} aria-hidden="true" /><span>{empty}</span></div>;
  }
  return (
    <div className="owner-stock-list">
      {items.map((item) => {
        const percent = item.reorderLevel > 0 ? Math.min(100, Math.round((item.closingBaseQty / item.reorderLevel) * 100)) : 100;
        return (
          <div className={`owner-stock-row ${item.low ? "low" : ""}`} key={item.id}>
            <div className="stock-line">
              <span className="stock-name">{item.name}</span>
              <span className={`stock-note ${item.low ? "red" : "teal"}`}>{item.low ? "Low" : "Healthy"}</span>
            </div>
            <div className="stock-meta">
              <span>{formatCount(item.closingBaseQty)} {item.baseUnit}</span>
              <span>{item.reorderLevel > 0 ? `${percent}% of threshold` : "No threshold"}</span>
            </div>
            <div className="progress"><span className={item.low ? "red" : "teal"} style={{ width: `${percent}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}

export async function OwnerDashboard({ userName }: { userName: string }) {
  const configured = isDatabaseConfigured();
  let snapshot: OwnerDashboardSnapshot | null = null;
  let connectionError = "";

  if (configured) {
    try {
      snapshot = await getOwnerDashboardSnapshot();
    } catch (error) {
      connectionError = error instanceof Error ? error.message : "Database is unavailable";
    }
  }

  const today = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const ownerName = snapshot?.ownerName ?? userName;

  return (
    <main className="page-wrap owner-dashboard">
      <div className="page-heading">
        <div>
          <p className="date-line"><CalendarDays size={15} aria-hidden="true" /> {today}</p>
          <h1>{greeting()}, {ownerName}</h1>
          <p className="subtitle">Five live signals for {snapshot?.factoryName ?? "the factory"}, read-only: orders, stock, variance, unit cost, and receivables.</p>
        </div>
        <div className="heading-actions">
          <span className="soft-pill owner-readonly-pill"><ShieldCheck size={13} aria-hidden="true" /> Read-only</span>
          <Link href="/accountant/reports" className="secondary-button"><BarChart3 size={16} aria-hidden="true" /> Reports</Link>
          <Link href="/costing" className="secondary-button"><ReceiptText size={16} aria-hidden="true" /> Costing</Link>
        </div>
      </div>

      {!configured || connectionError ? (
        <div className="setup-banner" role="alert">
          <span className="setup-icon" aria-hidden="true"><ShieldCheck size={20} /></span>
          <div>
            <strong>Connect your database to go live</strong>
            <p>{connectionError || "Set MONGODB_URI in .env.local, then load factory settings and master records."}</p>
          </div>
        </div>
      ) : null}

      {snapshot ? (
        <>
          <div className="owner-meta">
            <span className="soft-pill"><CalendarDays size={13} aria-hidden="true" /> Today</span>
            <span className="soft-pill">Updated {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(snapshot.generatedAt))}</span>
            <span className="soft-pill"><ShieldCheck size={13} aria-hidden="true" /> Owner oversight</span>
          </div>

          <div className="owner-widget-grid">
            <section className="panel owner-widget owner-orders-widget">
              <div className="panel-header">
                <h2>Orders by status</h2>
                <Link href="/records/orders" className="text-button">All orders <ChevronRight size={15} aria-hidden="true" /></Link>
              </div>
              <div className="owner-order-kpis">
                <div className="owner-total">
                  <span className="metric-icon teal" aria-hidden="true"><ShoppingCart size={18} /></span>
                  <div><strong>{formatCount(snapshot.todayOrders.total)}</strong><span>orders received today</span></div>
                </div>
                <div className="owner-status-list">
                  {snapshot.todayOrders.byStatus.map((row) => (
                    <span className="owner-status-item" key={row.status}>
                      <StatusPill value={row.status} />
                      <b>{formatCount(row.count)}</b>
                    </span>
                  ))}
                </div>
              </div>
              {snapshot.todayOrders.recent.length ? (
                <div className="table-wrap">
                  <table className="owner-compact-table">
                    <thead><tr><th>Order</th><th>Customer</th><th>Time</th><th>Value</th><th>Status</th></tr></thead>
                    <tbody>
                      {snapshot.todayOrders.recent.map((order) => (
                        <tr key={order.id}>
                          <td><Link className="source-link mono" href={`/records/orders?record=${encodeURIComponent(order.id)}`}>#{order.id.slice(-6).toUpperCase()}</Link><small>{formatCount(order.lineCount)} lines</small></td>
                          <td><strong>{order.customerName}</strong></td>
                          <td>{timeLabel(order.requestedAt)}</td>
                          <td>{formatPaisa(order.totalPaisa)}</td>
                          <td><StatusPill value={order.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <div className="owner-widget-empty"><ClipboardList size={18} aria-hidden="true" /><span>No orders received today.</span></div>}
            </section>

            <section className="panel owner-widget owner-stock-widget">
              <div className="panel-header">
                <h2>Balances to watch</h2>
                <Link href="/stock" className="icon-button" aria-label="Open stock ledger"><ChevronRight size={17} aria-hidden="true" /></Link>
              </div>
              <div className="owner-stock-block">
                <div className="owner-stock-heading">
                  <span><Boxes size={15} aria-hidden="true" /> Finished goods</span>
                  <small>{snapshot.stock.finishedThreshold > 0 ? `Low at ${formatCount(snapshot.stock.finishedThreshold)} packets` : "No threshold yet"}</small>
                </div>
                <StockList items={snapshot.stock.finished} empty="No finished-goods balances yet." />
              </div>
              <div className="owner-stock-block">
                <div className="owner-stock-heading">
                  <span><Factory size={15} aria-hidden="true" /> Raw materials &amp; packaging</span>
                  <small>Reorder levels from master data</small>
                </div>
                <StockList items={snapshot.stock.materials} empty="No raw-material or packaging balances yet." />
              </div>
              <div className="owner-widget-foot">
                <span>{formatCount(snapshot.stock.lowCount)} item{snapshot.stock.lowCount === 1 ? "" : "s"} at or below threshold</span>
                <Link href="/stock" className="text-button">Stock ledger <ChevronRight size={15} aria-hidden="true" /></Link>
              </div>
            </section>

            <section className="panel owner-widget owner-variance-widget">
              <div className="panel-header">
                <h2>Runs to review</h2>
                <span className={`soft-pill ${snapshot.variance.totalFlagged ? "warn-pill" : ""}`}><TriangleAlert size={13} aria-hidden="true" /> {formatCount(snapshot.variance.totalFlagged)}</span>
              </div>
              {snapshot.variance.runs.length ? (
                <div className="owner-alert-list">
                  {snapshot.variance.runs.map((run) => (
                    <Link className="owner-alert-row" href={`/records/production-runs?record=${encodeURIComponent(run.id)}`} key={run.id}>
                      <span className="owner-alert-icon" aria-hidden="true"><TriangleAlert size={16} /></span>
                      <div className="owner-alert-copy">
                        <strong>{run.productName}</strong>
                        <span>{formatDate(run.runDate)} · output {formatCount(run.actualOutputQty)} / {formatCount(run.plannedOutputQty)}</span>
                        <small>{run.flags.length ? run.flags.join(" · ") : `${run.yieldVariancePct.toFixed(1)}% yield variance`}</small>
                      </div>
                      <span className="owner-alert-value">{run.yieldVariancePct > 0 ? "+" : ""}{run.yieldVariancePct.toFixed(1)}%</span>
                    </Link>
                  ))}
                </div>
              ) : <div className="owner-widget-empty owner-widget-ok"><ShieldCheck size={18} aria-hidden="true" /><span>No flagged production runs.</span></div>}
              <div className="owner-widget-foot"><span>Newest flagged runs first</span><Link href="/records/production-runs" className="text-button">Production <ChevronRight size={15} aria-hidden="true" /></Link></div>
            </section>

            <section className="panel owner-widget owner-cost-widget">
              <div className="panel-header">
                <h2>Cost per packet</h2>
                <Link href="/costing" className="text-button">Costing <ChevronRight size={15} aria-hidden="true" /></Link>
              </div>
              {snapshot.costs.length ? (
                <div className="owner-cost-list">
                  {snapshot.costs.slice(0, 5).map((row) => (
                    <Link className="owner-cost-row" href={`/records/production-runs?record=${encodeURIComponent(row.runId)}`} key={row.productId}>
                      <div><strong>{row.productName}</strong><span>{row.sku || "Product"} · {formatDate(row.runDate)}</span></div>
                      <div className="owner-cost-values">
                        <strong>{formatPaisa(row.costPerPacketPaisa)}</strong>
                        <span className={row.marginPaisa < 0 ? "margin-negative" : "margin-positive"}>{formatPaisa(row.marginPaisa)} · {row.marginPct.toFixed(1)}%</span>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : <div className="owner-widget-empty"><ReceiptText size={18} aria-hidden="true" /><span>No posted run costs yet.</span></div>}
              <div className="owner-widget-foot"><span>Latest posted run per product</span><span className="mono">{formatCount(snapshot.costs.length)} products</span></div>
            </section>

            <section className="panel owner-widget owner-outstanding-widget">
              <div className="panel-header">
                <h2>Outstanding dues</h2>
                <Link href="/accountant/reports/payments" className="text-button">Ageing report <ChevronRight size={15} aria-hidden="true" /></Link>
              </div>
              <div className="owner-outstanding-total">
                <span className="metric-icon red" aria-hidden="true"><WalletCards size={18} /></span>
                <div><strong>{formatPaisa(snapshot.outstanding.totalPaisa)}</strong><span>active receivables</span></div>
              </div>
              {snapshot.outstanding.customers.length ? (
                <div className="owner-dues-list">
                  {snapshot.outstanding.customers.map((customer) => (
                    <div className="owner-due-row" key={customer.customerId || customer.customerName}>
                      <div><strong>{customer.customerName}</strong><span>{formatCount(customer.invoiceCount)} open invoice{customer.invoiceCount === 1 ? "" : "s"}</span></div>
                      <b>{formatPaisa(customer.outstandingPaisa)}</b>
                    </div>
                  ))}
                </div>
              ) : <div className="owner-widget-empty owner-widget-ok"><ShieldCheck size={18} aria-hidden="true" /><span>No outstanding dues.</span></div>}
              <div className="owner-widget-foot"><span>Top customers by balance</span><span className="mono">{formatCount(snapshot.outstanding.customers.length)} shown</span></div>
            </section>
          </div>
        </>
      ) : null}
    </main>
  );
}
