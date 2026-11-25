"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  BarChart3, Boxes, ChevronRight, ClipboardList, Factory, LayoutDashboard,
  LifeBuoy, MapPinned, PackageCheck, ReceiptText, Settings2, ShieldCheck, ShoppingCart,
  Sparkles, TriangleAlert, Users, WalletCards,
} from "lucide-react";
import { SignOutButton } from "@/src/components/sign-out-button";
import { roleLabels, type Role } from "@/src/lib/rbac";
import { roleNavigation, type NavIcon, type NavItem } from "@/src/lib/navigation";

const icons: Record<NavIcon, typeof LayoutDashboard> = {
  overview: LayoutDashboard,
  orders: ShoppingCart,
  production: Factory,
  stock: Boxes,
  customers: Users,
  invoices: ReceiptText,
  payments: WalletCards,
  users: Users,
  settings: Settings2,
  audit: ShieldCheck,
  products: PackageCheck,
  purchases: ClipboardList,
  bom: ClipboardList,
  overheads: WalletCards,
  reports: BarChart3,
  visits: MapPinned,
  planning: TriangleAlert,
};

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "GF";
}

export function RoleShell({
  children,
  role,
  userName,
  workspaceName,
  counts,
}: {
  children: ReactNode;
  role: Role;
  userName: string;
  workspaceName: string;
  counts: { orders: number; production: number };
}) {
  const pathname = usePathname();
  const navigation = roleNavigation[role];
  const allItems = navigation.groups.flatMap((group) => group.items);
  const activeLabel = allItems.find((item) => (
    item.href === navigation.home ? pathname === navigation.home : pathname.startsWith(item.href)
  ))?.label ?? "Workspace";

  const renderItem = (item: NavItem) => {
    const active = item.href === navigation.home ? pathname === navigation.home : pathname.startsWith(item.href);
    const Icon = icons[item.icon];
    const badge = item.badgeKey ? counts[item.badgeKey] : 0;
    return (
      <Link key={item.href} href={item.href} className={`nav-item ${active ? "active" : ""}`}>
        <Icon size={18} />
        <span>{item.label}</span>
        {badge > 0 ? <span className="nav-badge">{badge}</span> : null}
      </Link>
    );
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Sparkles size={17} /></span><span>grainflow</span></div>
        <div className="workspace-card">
          <div className="workspace-avatar">{initials(workspaceName)}</div>
          <div><span className="tiny-label">WORKSPACE</span><div className="workspace-name">{workspaceName}</div></div>
        </div>
        {navigation.groups.map((group) => (
          <nav className="nav-section" key={group.label}>
            <div className="nav-label">{group.label}</div>
            {group.items.map(renderItem)}
          </nav>
        ))}
        <div className="sidebar-footer">
          <Link href="/records/audit-logs" className="support-card">
            <span className="support-icon"><LifeBuoy size={17} /></span>
            <span><strong>Traceability</strong><small>Every movement is audited</small></span>
            <ChevronRight size={15} />
          </Link>
          <div className="user-card">
            <span className="user-avatar">{initials(userName)}</span>
            <span><strong>{userName}</strong><small className="role-badge">{roleLabels[role]}</small></span>
            <SignOutButton compact />
          </div>
        </div>
      </aside>

      <section className="content">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark"><Sparkles size={15} /></span> grainflow</div>
          <div className="breadcrumb"><span>{roleLabels[role]}</span><ChevronRight size={14} /><strong>{activeLabel}</strong></div>
          <div className="top-actions">
            <span className="soft-pill role-badge">{roleLabels[role]}</span>
            <SignOutButton compact />
            <span className="top-avatar">{initials(userName)}</span>
          </div>
        </header>
        {children}
      </section>

      <nav className="mobile-nav">
        {navigation.mobile.map((item) => {
          const Icon = icons[item.icon];
          const active = item.href === navigation.home ? pathname === navigation.home : pathname.startsWith(item.href);
          return <Link key={item.href} href={item.href} className={active ? "active" : ""}><Icon size={19} /><span>{item.label}</span></Link>;
        })}
      </nav>
    </div>
  );
}
