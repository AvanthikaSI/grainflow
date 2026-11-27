import Link from "next/link";
import {
  ArrowUpRight, Boxes, CalendarDays, ChevronRight, ClipboardList, Factory,
  PackageCheck, ShieldCheck, ShoppingCart, WalletCards,
} from "lucide-react";
import { formatCount, formatPaisa } from "@/src/lib/money";
import { formatDate, StatusPill } from "@/src/components/ui";
import { getDashboardSnapshot, type DashboardSnapshot } from "@/src/services/dashboard.service";
import { isDatabaseConfigured } from "@/src/lib/db";
import { canAccess, roleLabels, type Role } from "@/src/lib/rbac";
import { roleNavigation } from "@/src/lib/navigation";

type MetricKey = "ordersToday" | "monthRevenuePaisa" | "productionOutputQty" | "inventoryValuePaisa" | "outstandingPaisa" | "flaggedRuns" | "lowStockItems";

const roleMetrics: Record<Role, MetricKey[]> = {
  salesman: ["ordersToday", "lowStockItems"],
  admin: ["ordersToday", "monthRevenuePaisa", "flaggedRuns", "lowStockItems"],
  production: ["productionOutputQty", "flaggedRuns", "lowStockItems", "inventoryValuePaisa"],
  accountant: ["monthRevenuePaisa", "outstandingPaisa", "ordersToday", "inventoryValuePaisa"],
  owner: ["ordersToday", "monthRevenuePaisa", "productionOutputQty", "outstandingPaisa"],
};

const metricMeta: Record<MetricKey, { label: string; note: string; icon: typeof ShoppingCart; color: string; format: (value: number) => string }> = {
  ordersToday: { label: "Orders today", note: "Submitted across customers", icon: ShoppingCart, color: "teal", format: formatCount },
  monthRevenuePaisa: { label: "Invoice value", note: "Active invoices this month", icon: WalletCards, color: "purple", format: formatPaisa },
  productionOutputQty: { label: "Production output", note: "Good packets in last 30 days", icon: Factory, color: "orange", format: formatCount },
  inventoryValuePaisa: { label: "Inventory value", note: "Ledger-valued stock on hand", icon: Boxes, color: "red", format: formatPaisa },
  outstandingPaisa: { label: "Outstanding dues", note: "Active invoice receivables", icon: WalletCards, color: "red", format: formatPaisa },
  flaggedRuns: { label: "Variance alerts", note: "Runs outside BOM tolerance", icon: Factory, color: "orange", format: formatCount },
  lowStockItems: { label: "Low stock", note: "At or below reorder level", icon: Boxes, color: "red", format: formatCount },
};

export async function RoleHome({ role, userName, userId }: { role: Role; userName: string; userId?: string }) {
  let snapshot: DashboardSnapshot | null = null;
  let connectionError = "";
  if (isDatabaseConfigured()) {
    try {
      snapshot = await getDashboardSnapshot({ role, id: userId });
    } catch (error) {
      connectionError = error instanceof Error ? error.message : "Database is unavailable";
    }
  }

  const today = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const navigation = roleNavigation[role];
  const canViewOrders = canAccess(role, "orders.read");
  const canViewStock = canAccess(role, "stock.read");
  const canViewProduction = canAccess(role, "production-runs.read");
  const canViewAudits = canAccess(role, "audit-logs.read");

  return (
    <main className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="date-line"><CalendarDays size={15} aria-hidden="true" /> {today}</p>
          <h1>{roleLabels[role]} workspace</h1>
          <p className="subtitle">Signed in as {userName}. Live data is scoped to your role.</p>
        </div>
        <div className="heading-actions">
          <Link href={navigation.groups[0].items[1]?.href ?? navigation.home} className="primary-button">
            Open workspace <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>

      {!isDatabaseConfigured() || connectionError ? (
        <div className="setup-banner" role="alert">
          <span className="setup-icon" aria-hidden="true"><ShieldCheck size={20} /></span>
          <div>
            <strong>Connect your database to go live</strong>
            <p>{connectionError || "Set MONGODB_URI in .env.local, then add your factory settings and master records."}</p>
          </div>
        </div>
      ) : null}

      <div className={`metrics-grid metrics-${roleMetrics[role].length}`}>
        {roleMetrics[role].map((key) => {
          const meta = metricMeta[key];
          const Icon = meta.icon;
          return (
            <div className="metric-card" key={key}>
              <div className="metric-top">
                <span className={`metric-icon ${meta.color}`} aria-hidden="true"><Icon size={17} /></span>
                <span className="metric-label">{meta.label}</span>
                <ArrowUpRight size={15} className="metric-arrow" aria-hidden="true" />
              </div>
              <div className="metric-value">{meta.format(Number(snapshot?.metrics[key] ?? 0))}</div>
              <div className="metric-note">{meta.note}</div>
            </div>
          );
        })}
      </div>

      <div className="main-grid">
        {canViewOrders ? (
          <section className="panel orders-panel">
            <div className="panel-header">
              <h2>Recent orders</h2>
              <Link href="/records/orders" className="text-button">View all <ChevronRight size={15} aria-hidden="true" /></Link>
            </div>
            {snapshot?.orders.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Status</th></tr></thead>
                  <tbody>
                    {snapshot.orders.slice(0, 6).map((order) => (
                      <tr key={String(order.id)}>
                        <td><span className="order-id">#{String(order.id).slice(-6).toUpperCase()}</span><small>{formatDate(order.requestedAt)}</small></td>
                        <td><strong>{String(order.customerName)}</strong></td>
                        <td>{formatCount(Number(order.lineCount))}</td>
                        <td><StatusPill value={order.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><ClipboardList size={20} /></span><div><strong>No orders yet</strong><p>Orders will appear here as they are submitted.</p></div></div>}
          </section>
        ) : null}

        {canViewStock ? (
          <section className="panel stock-panel">
            <div className="panel-header">
              <h2>Stock snapshot</h2>
              <Link href="/stock" className="icon-button" aria-label="Open stock ledger"><ChevronRight size={17} aria-hidden="true" /></Link>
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
            ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><Boxes size={20} /></span><div><strong>No stock movements</strong><p>Post a purchase or production run to build the ledger.</p></div></div>}
            <Link href="/stock" className="panel-link">Open inventory <ChevronRight size={15} aria-hidden="true" /></Link>
          </section>
        ) : null}
      </div>

      <div className="lower-grid">
        {canViewProduction ? (
          <section className="panel production-panel">
            <div className="panel-header">
              <h2>Output &amp; variance</h2>
              <span className="soft-pill">{snapshot?.production.length ?? 0} runs</span>
            </div>
            {snapshot?.production.length ? (
              <div className="activity-list">
                {snapshot.production.slice(0, 5).map((run) => (
                  <div className="activity-item" key={String(run.id)}>
                    <span className="activity-icon green" aria-hidden="true"><PackageCheck size={15} /></span>
                    <div><strong>{String(run.productName)} · {formatCount(Number(run.actualOutputQty))}</strong><span>{formatDate(run.runDate)} · {Number(run.yieldVariancePct).toFixed(1)}% yield variance</span></div>
                    <span className="activity-amount">{formatCount(Array.isArray(run.flags) ? run.flags.length : 0)} flags</span>
                  </div>
                ))}
              </div>
            ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><Factory size={20} /></span><div><strong>No production runs</strong><p>Post a run to see planned versus actual output.</p></div></div>}
          </section>
        ) : null}

        {canViewAudits ? (
          <section className="panel audit-panel">
            <div className="panel-header">
              <h2>Recent activity</h2>
              <Link href="/records/audit-logs" className="text-button">Audit trail <ChevronRight size={15} aria-hidden="true" /></Link>
            </div>
            {snapshot?.audits.length ? (
              <div className="activity-list">
                {snapshot.audits.map((audit) => (
                  <div className="activity-item" key={String(audit.id)}>
                    <span className={`activity-icon ${audit.action === "cancel" ? "amber" : audit.action === "create" ? "green" : "blue"}`} aria-hidden="true"><ShieldCheck size={15} /></span>
                    <div><strong>{String(audit.action)} · {String(audit.collectionName)}</strong><span>{String(audit.userName)} · {formatDate(audit.at)}</span></div>
                  </div>
                ))}
              </div>
            ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><ShieldCheck size={20} /></span><div><strong>No audit events</strong><p>Mutations will appear here automatically.</p></div></div>}
          </section>
        ) : null}
      </div>

      <div className="quick-strip">
        <div><h2>Set up and operate</h2></div>
        <div className="quick-links">
          {navigation.groups.flatMap((group) => group.items).slice(0, 6).map((item) => (
            <Link href={item.href} key={item.href}><ChevronRight size={15} aria-hidden="true" /> {item.label}</Link>
          ))}
        </div>
      </div>
    </main>
  );
}
