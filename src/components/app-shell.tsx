"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  BarChart3, Boxes, ChevronDown, ChevronRight, ClipboardList, Factory, LayoutDashboard,
  LifeBuoy, LogOut, MapPinned, Menu, Moon, PackageCheck, ReceiptText, Settings2, ShieldCheck,
  ShoppingCart, Sun, TriangleAlert, Users, WalletCards, X,
} from "lucide-react";
import { GrainflowLogo } from "@/src/components/grainflow-logo";
import { SignOutButton } from "@/src/components/sign-out-button";
import { useConfirm } from "@/src/components/confirm-dialog";
import { canAccess, roleLabels, type Role } from "@/src/lib/rbac";
import { roleNavigation, type NavIcon, type NavItem } from "@/src/lib/navigation";
import { applyTheme, readStoredTheme, THEME_CHANGE_EVENT, type ThemeMode } from "@/src/lib/theme";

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

function isRouteActive(pathname: string, href: string, rootHref: string) {
  return href === rootHref ? pathname === rootHref : pathname.startsWith(href);
}

export function AppShell({
  children,
  counts,
  workspaceName,
  userName,
  userEmail,
  role,
  rootHref,
  traceHref,
}: {
  children: ReactNode;
  counts: { orders: number; production: number };
  workspaceName: string;
  userName: string;
  userEmail?: string;
  role: Role;
  rootHref: string;
  traceHref: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const confirm = useConfirm();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [mounted, setMounted] = useState(false);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const navigation = roleNavigation[role];
  const allItems = navigation.groups.flatMap((group) => group.items);
  const roleHomeHref = navigation.home || rootHref;
  const activeLabel = allItems.find((item) => isRouteActive(pathname, item.href, roleHomeHref))?.label ?? "Workspace";
  const primaryWorkspaceHref = navigation.groups[0]?.items[1]?.href ?? roleHomeHref;
  const profileMenuLinks = [
    { href: roleHomeHref, label: "Role overview", icon: LayoutDashboard, show: true },
    { href: primaryWorkspaceHref, label: "Open workspace", icon: ClipboardList, show: primaryWorkspaceHref !== roleHomeHref },
    { href: "/stock", label: "Stock ledger", icon: Boxes, show: true },
    { href: "/records/audit-logs", label: "Audit trail", icon: ShieldCheck, show: canAccess(role, "audit-logs.read") },
    { href: "/settings", label: "Factory settings", icon: Settings2, show: canAccess(role, "settings.read") },
  ].filter((item) => item.show);

  const navigateFromProfileMenu = (href: string, event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setProfileOpen(false);
    if (pathname !== href) router.push(href);
  };

  useEffect(() => {
    setMounted(true);
    setTheme(readStoredTheme());
    const onThemeChange = (event: Event) => {
      const next = (event as CustomEvent<ThemeMode>).detail;
      if (next === "light" || next === "dark") setTheme(next);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
    setProfileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!profileOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [profileOpen]);

  const handleThemeSelect = (next: ThemeMode) => {
    setTheme(next);
    applyTheme(next);
  };

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    const desktopQuery = window.matchMedia("(min-width: 761px)");
    const onBreakpointChange = (event: MediaQueryListEvent) => {
      if (event.matches) setDrawerOpen(false);
    };
    if (desktopQuery.matches) {
      setDrawerOpen(false);
      return;
    }
    window.addEventListener("keydown", onKeyDown);
    desktopQuery.addEventListener("change", onBreakpointChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      desktopQuery.removeEventListener("change", onBreakpointChange);
    };
  }, [drawerOpen]);

  const renderItem = (item: NavItem) => {
    const active = isRouteActive(pathname, item.href, rootHref);
    const Icon = icons[item.icon];
    const badge = item.badgeKey ? counts[item.badgeKey] : 0;
    return (
      <Link
        key={item.href}
        href={item.href}
        className={`nav-item ${active ? "active" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={18} aria-hidden="true" />
        <span>{item.label}</span>
        {badge > 0 ? <span className="nav-badge">{badge}</span> : null}
      </Link>
    );
  };

  const navBody = (
    <>
      <div className="workspace-card">
        <div className="workspace-avatar" aria-hidden="true">{initials(workspaceName)}</div>
        <div className="workspace-meta">
          <span className="workspace-label">Workspace</span>
          <div className="workspace-name" translate="no">{workspaceName}</div>
        </div>
      </div>

      {navigation.groups.map((group) => (
        <nav className="nav-section" key={group.label} aria-label={group.label}>
          <div className="nav-label">{group.label}</div>
          {group.items.map(renderItem)}
        </nav>
      ))}

      <div className="sidebar-footer">
        <Link href={traceHref} className="support-card">
          <span className="support-icon" aria-hidden="true"><LifeBuoy size={16} /></span>
          <span>
            <strong>Traceability</strong>
            <small>Every movement is audited</small>
          </span>
          <ChevronRight size={15} aria-hidden="true" />
        </Link>
        <div className="user-card">
          <span className="user-avatar" aria-hidden="true">{initials(userName)}</span>
          <span>
            <strong>{userName}</strong>
            <small>{roleLabels[role]}</small>
          </span>
          <SignOutButton compact />
        </div>
      </div>
    </>
  );

  if (!mounted) {
    return (
      <div className="app-shell shell-hydrating">
        <section className="content">
          <div id="main-content" tabIndex={-1}>{children}</div>
        </section>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">Skip to main content</a>

      <aside className="sidebar" aria-label="Workspace navigation">
        <div className="brand" translate="no">
          <GrainflowLogo size="sidebar" />
        </div>
        {navBody}
      </aside>

      {drawerOpen ? (
        <>
          <div
            className="mobile-drawer-backdrop open"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="mobile-drawer open"
            aria-label="Mobile navigation"
          >
            <div className="mobile-drawer-head">
              <div className="mobile-brand" translate="no">
                <GrainflowLogo size="compact" />
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            {navBody}
          </aside>
        </>
      ) : null}

      <section className="content">
        <header className="topbar">
          <div className="mobile-brand">
            <button
              type="button"
              className="mobile-menu-trigger"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <GrainflowLogo size="compact" />
          </div>
          <div className="breadcrumb" aria-label="Breadcrumb">
            <span>{roleLabels[role]}</span>
            <ChevronRight size={14} aria-hidden="true" />
            <strong>{activeLabel}</strong>
          </div>
          <div className="top-actions">
            <span className="soft-pill role-badge">{roleLabels[role]}</span>
            <div className="profile-menu-anchor" ref={profileRef}>
              <button
                type="button"
                className="profile-trigger"
                onClick={() => setProfileOpen((current) => !current)}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                aria-label="Open account menu"
              >
                <span className="top-avatar" aria-hidden="true">{initials(userName)}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {profileOpen ? (
                <div className="profile-popover" role="menu" aria-label="Account and appearance">
                  <div className="profile-popover-head">
                    <span className="user-avatar" aria-hidden="true">{initials(userName)}</span>
                    <div className="profile-popover-meta">
                      <strong>{userName}</strong>
                      <small>{userEmail || `${roleLabels[role]} account`}</small>
                    </div>
                  </div>
                  <div className="profile-popover-badges">
                    <span className="soft-pill role-badge">{roleLabels[role]}</span>
                    <span className="profile-popover-workspace" translate="no">{workspaceName}</span>
                  </div>
                  <div className="profile-menu-divider" role="separator" />
                  <div className="profile-theme-block">
                    <span className="profile-theme-label">Appearance</span>
                    <div className="profile-theme-switch" role="group" aria-label="Theme mode">
                      <button
                        type="button"
                        className={`profile-theme-option ${theme === "light" ? "active" : ""}`}
                        aria-pressed={theme === "light"}
                        onClick={() => handleThemeSelect("light")}
                      >
                        <Sun size={14} aria-hidden="true" />
                        <span>Light</span>
                      </button>
                      <button
                        type="button"
                        className={`profile-theme-option ${theme === "dark" ? "active" : ""}`}
                        aria-pressed={theme === "dark"}
                        onClick={() => handleThemeSelect("dark")}
                      >
                        <Moon size={14} aria-hidden="true" />
                        <span>Dark</span>
                      </button>
                    </div>
                  </div>
                  <div className="profile-menu-divider" role="separator" />
                  <div className="profile-menu-links">
                    {profileMenuLinks.map((item) => {
                      const Icon = item.icon;
                      const current = item.href === "/" ? pathname === "/" : item.href === roleHomeHref ? pathname === roleHomeHref : pathname.startsWith(item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className={`profile-menu-item ${current ? "active" : ""}`}
                          role="menuitem"
                          aria-current={current ? "page" : undefined}
                          onClick={(event) => navigateFromProfileMenu(item.href, event)}
                        >
                          <Icon size={15} aria-hidden="true" />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                  <div className="profile-menu-divider" role="separator" />
                  <button
                    type="button"
                    className="profile-menu-item danger"
                    role="menuitem"
                    onClick={() => {
                      setProfileOpen(false);
                      void confirm({
                        title: "Sign out of Grainflow?",
                        description: "Any unsaved changes on this page will be lost. You can sign back in at any time.",
                        confirmLabel: "Sign out",
                        tone: "danger",
                      }).then((accepted) => {
                        if (accepted) return signOut({ callbackUrl: "/login" });
                      });
                    }}
                  >
                    <LogOut size={15} aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <div id="main-content" tabIndex={-1}>
          {children}
        </div>
      </section>

      <nav className="mobile-nav" aria-label="Primary mobile shortcuts">
        {navigation.mobile.map((item) => {
          const Icon = icons[item.icon];
          const active = isRouteActive(pathname, item.href, rootHref);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={active ? "active" : ""}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
