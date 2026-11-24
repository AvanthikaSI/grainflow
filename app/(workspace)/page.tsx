import Link from "next/link";
import {
  ArrowUpRight, BarChart3, Boxes, CalendarDays, ChevronRight, ClipboardList, Factory,
  FileText, PackageCheck, Plus, ShieldCheck, ShoppingCart, Sparkles, WalletCards,
} from "lucide-react";
import { formatCount, formatPaisa } from "@/src/lib/money";
import { isDatabaseConfigured } from "@/src/lib/db";
import { getDashboardSnapshot, type DashboardSnapshot } from "@/src/services/dashboard.service";
import { formatDate, StatusPill } from "@/src/components/ui";

export const dynamic = "force-dynamic";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function Metric({ icon: Icon, label, value, note, color }: { icon: typeof ShoppingCart; label: string; value: string; note: string; color: string }) {
  return (
    <div className="metric-card">
      <div className="metric-top"><span className={`metric-icon ${color}`}><Icon size={18} /></span><ArrowUpRight size={16} className="metric-arrow" /></div>
      <p className="eyebrow">{label}</p>
      <div className="metric-value">{value}</div>
      <div className="metric-note">{note}</div>
    </div>
  );
}

export default async function DashboardPage() {
  const configured = isDatabaseConfigured();
  let snapshot: DashboardSnapshot | null = null;
  let connectionError = "";
  if (configured) {
    try {
      snapshot = await getDashboardSnapshot();
    } catch (error) {
      connectionError = error instanceof Error ? error.message : "Database is unavailable";
    }
  }

  const today = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const production = snapshot?.production ?? [];
  const averageYield = production.length
    ? production.reduce((total, run) => total + (run.plannedOutputQty ? (Number(run.actualOutputQty) / Number(run.plannedOutputQty)) * 100 : 0), 0) / production.length
    : 0;

  return (
    <main className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="date-line"><CalendarDays size={15} /> {today}</p>
          <h1>{greeting()}, {snapshot?.ownerName ?? "there"} <span className="heading-spark"><Sparkles size={20} /></span></h1>
          <p className="subtitle">A live view of orders, stock, production and audit activity across your factory.</p>
        </div>
        <div className="heading-actions">
          <Link href="/stock" className="secondary-button"><Boxes size={16} /> Stock ledger</Link>
          <Link href="/records/orders" className="primary-button"><Plus size={17} /> New order</Link>
        </div>
      </div>

      {!configured || connectionError ? (
        <div className="setup-banner">
          <span className="setup-icon"><ShieldCheck size={20} /></span>
          <div>
            <strong>Connect your database to go live</strong>
            <p>{connectionError || "Set MONGODB_URI in .env.local, then add your factory settings and master records."}</p>
          </div>
          <Link href="/settings" className="secondary-button">Open setup <ChevronRight size={15} /></Link>
        </div>
      ) : null}

      <div className="metrics-grid">
        <Metric icon={ShoppingCart} label="Orders today" value={formatCount(snapshot?.metrics.ordersToday ?? 0)} note="Submitted across all customers" color="teal" />
        <Metric icon={WalletCards} label="Invoice value" value={formatPaisa(snapshot?.metrics.monthRevenuePaisa ?? 0)} note="Active invoices this month" color="purple" />
        <Metric icon={Factory} label="Production output" value={formatCount(snapshot?.metrics.productionOutputQty ?? 0)} note="Good packets in the last 30 days" color="orange" />
        <Metric icon={Boxes} label="Inventory value" value={formatPaisa(snapshot?.metrics.inventoryValuePaisa ?? 0)} note="Ledger-valued stock on hand" color="red" />
      </div>

      <div className="main-grid">
        <section className="panel orders-panel">
          <div className="panel-header">
            <div><p className="eyebrow">LIVE PIPELINE</p><h2>Order activity</h2></div>
            <Link href="/records/orders" className="text-button">View all <ChevronRight size={15} /></Link>
          </div>
          <div className="order-summary">
            <div><span className="summary-number">{formatCount(snapshot?.orders.length ?? 0)}</span><span className="summary-label">recent orders</span></div>
            <div className="summary-divider" />
            <div><span className="summary-number accent">{formatCount(snapshot?.metrics.flaggedRuns ?? 0)}</span><span className="summary-label">variance alerts</span></div>
            <div className="summary-divider" />
            <div><span className="summary-number">{formatCount(snapshot?.metrics.lowStockItems ?? 0)}</span><span className="summary-label">low-stock items</span></div>
          </div>
          {snapshot?.orders.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>ORDER</th><th>CUSTOMER</th><th>ITEMS</th><th>STATUS</th><th /></tr></thead>
                <tbody>
                  {snapshot.orders.map((order) => (
                    <tr key={String(order.id)}>
                      <td><span className="order-id">#{String(order.id).slice(-6).toUpperCase()}</span><small>{formatDate(order.requestedAt)}</small></td>
                      <td><div className="customer-cell"><span className="customer-avatar">{String(order.customerName).slice(0, 2).toUpperCase()}</span><span><strong>{String(order.customerName)}</strong><small>{Number(order.lineCount)} line items</small></span></div></td>
                      <td className="amount">{formatCount(Number(order.lineCount))}</td>
                      <td><StatusPill value={order.status} /></td>
                      <td><Link href="/records/orders" className="row-more"><ChevronRight size={16} /></Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState icon={ClipboardList} title="No orders yet" message="Create an order to start the sales pipeline." href="/records/orders" action="New order" />}
        </section>

        <section className="panel stock-panel">
          <div className="panel-header">
            <div><p className="eyebrow">INVENTORY HEALTH</p><h2>Stock snapshot</h2></div>
            <Link href="/stock" className="icon-button" aria-label="Open inventory"><ChevronRight size={17} /></Link>
          </div>
          {snapshot?.stock.length ? (
            <div className="stock-list">
              {snapshot.stock.slice(0, 6).map((item) => {
                const closing = Number(item.closingBaseQty ?? 0);
                const reorder = Number(item.reorderLevel ?? 0);
                const percent = reorder > 0 ? Math.min(100, Math.round((closing / reorder) * 100)) : 100;
                return (
                  <div className="stock-item" key={String(item.id)}>
                    <div className="stock-line"><span className="stock-name">{String(item.name)}</span><span className={`stock-note ${item.low ? "red" : "teal"}`}>{item.low ? "Below reorder" : "Healthy"}</span></div>
                    <div className="stock-meta"><span>{formatCount(closing)} {String(item.baseUnit)}</span><span>{reorder > 0 ? `${percent}% of reorder` : "No threshold"}</span></div>
                    <div className="progress"><span className={item.low ? "red" : "teal"} style={{ width: `${percent}%` }} /></div>
                  </div>
                );
              })}
            </div>
          ) : <EmptyState icon={Boxes} title="No stock movements" message="Record a purchase or production run to build your ledger." href="/records/purchases" action="Add purchase" />}
          <Link href="/stock" className="panel-link">Open inventory <ChevronRight size={15} /></Link>
        </section>
      </div>

      <div className="lower-grid">
        <section className="panel production-panel">
          <div className="panel-header">
            <div><p className="eyebrow">PRODUCTION · RECENT RUNS</p><h2>Output & variance</h2></div>
            <span className="soft-pill">{production.length} runs</span>
          </div>
          {production.length ? (
            <div className="production-content">
              <div className="donut-wrap">
                <div className="donut"><div><strong>{Number.isFinite(averageYield) ? averageYield.toFixed(1) : "0.0"}%</strong><span>yield rate</span></div></div>
                <div className="legend"><span><i className="dot teal" />Good output <b>{formatCount(production.reduce((total, run) => total + Number(run.actualOutputQty ?? 0), 0))}</b></span><span><i className="dot orange" />Flagged runs <b>{snapshot?.metrics.flaggedRuns ?? 0}</b></span></div>
              </div>
              <div className="production-bars">
                <div className="bar-header"><span>Recent runs</span><span className="muted">Planned / actual</span></div>
                {production.slice(0, 4).map((run) => {
                  const planned = Number(run.plannedOutputQty ?? 0);
                  const actual = Number(run.actualOutputQty ?? 0);
                  const width = planned ? Math.min(100, Math.round((actual / planned) * 100)) : 0;
                  return (
                    <div className="bar-row" key={String(run.id)}>
                      <span>{String(run.productName)}</span>
                      <div className="bar-track"><i style={{ width: `${width}%` }} /><em style={{ left: "100%" }} /></div>
                      <strong>{formatCount(actual)}</strong>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : <EmptyState icon={Factory} title="No production runs" message="Post a run to see planned versus actual output." href="/records/production-runs" action="New run" />}
        </section>

        <section className="panel audit-panel">
          <div className="panel-header">
            <div><p className="eyebrow">TRACEABILITY</p><h2>Recent activity</h2></div>
            <Link href="/records/audit-logs" className="text-button">Audit trail <ChevronRight size={15} /></Link>
          </div>
          {snapshot?.audits.length ? (
            <div className="activity-list">
              {snapshot.audits.map((audit) => (
                <div className="activity-item" key={String(audit.id)}>
                  <span className={`activity-icon ${audit.action === "cancel" ? "amber" : audit.action === "create" ? "green" : "blue"}`}>
                    {audit.action === "create" ? <PackageCheck size={15} /> : audit.action === "cancel" ? <FileText size={15} /> : <BarChart3 size={15} />}
                  </span>
                  <div><strong>{String(audit.action)} · {String(audit.collectionName)}</strong><span>{String(audit.userName)} · {formatDate(audit.at)}</span></div>
                  <span className="activity-amount">{String(audit.documentId).slice(-4).toUpperCase()}</span>
                </div>
              ))}
            </div>
          ) : <EmptyState icon={ShieldCheck} title="No audit events" message="Mutations will appear here automatically." href="/records/audit-logs" action="Open audit trail" />}
        </section>
      </div>

      <div className="quick-strip">
        <div><p className="eyebrow">WORKSPACE SHORTCUTS</p><h2>Set up and operate</h2></div>
        <div className="quick-links">
          <Link href="/records/products"><PackageCheck size={16} /> Products</Link>
          <Link href="/records/inventory-items"><Boxes size={16} /> Inventory master</Link>
          <Link href="/records/bom"><ClipboardList size={16} /> BOM builder</Link>
          <Link href="/records/payments"><WalletCards size={16} /> Payments</Link>
        </div>
      </div>

      <div className="footer-note"><span><ShieldCheck size={14} /> Stock is ledger-backed and every mutation is audited</span><span>Outstanding · {formatPaisa(snapshot?.metrics.outstandingPaisa ?? 0)}</span></div>
    </main>
  );
}

function EmptyState({ icon: Icon, title, message, href, action }: { icon: typeof Boxes; title: string; message: string; href: string; action: string }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon size={21} /></span>
      <div><strong>{title}</strong><p>{message}</p></div>
      <Link href={href} className="text-button">{action} <ChevronRight size={14} /></Link>
    </div>
  );
}
