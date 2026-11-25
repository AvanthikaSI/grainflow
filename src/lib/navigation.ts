import type { Role } from "@/src/lib/rbac";

export type NavIcon = "overview" | "orders" | "production" | "stock" | "customers" | "invoices" | "payments" | "users" | "settings" | "audit" | "products" | "purchases" | "bom" | "overheads" | "reports" | "visits" | "planning";

export type NavItem = { href: string; label: string; icon: NavIcon; badgeKey?: "orders" | "production" };

export type NavGroup = { label: string; items: NavItem[] };

export type RoleNavigation = { home: string; groups: NavGroup[]; mobile: NavItem[] };

export const roleNavigation: Record<Role, RoleNavigation> = {
  salesman: {
    home: "/salesman",
    groups: [
      { label: "SALES", items: [
        { href: "/salesman", label: "Today", icon: "overview" },
        { href: "/records/orders", label: "My orders", icon: "orders", badgeKey: "orders" },
        { href: "/records/visits", label: "Visit log", icon: "visits" },
        { href: "/records/customers", label: "Customers", icon: "customers" },
        { href: "/records/products", label: "Products", icon: "products" },
      ] },
      { label: "REFERENCE", items: [
        { href: "/stock", label: "Stock availability", icon: "stock" },
      ] },
    ],
    mobile: [
      { href: "/salesman", label: "Today", icon: "overview" },
      { href: "/records/orders", label: "Orders", icon: "orders" },
      { href: "/records/visits", label: "Visits", icon: "visits" },
      { href: "/records/customers", label: "Customers", icon: "customers" },
      { href: "/records/products", label: "Products", icon: "products" },
    ],
  },
  admin: {
    home: "/admin",
    groups: [
      { label: "OPERATIONS", items: [
        { href: "/admin", label: "Overview", icon: "overview" },
        { href: "/records/orders", label: "Orders", icon: "orders", badgeKey: "orders" },
        { href: "/records/production-runs", label: "Production", icon: "production", badgeKey: "production" },
        { href: "/planning", label: "Planning & alerts", icon: "planning" },
        { href: "/costing", label: "Costing", icon: "overheads" },
        { href: "/stock", label: "Inventory", icon: "stock" },
      ] },
      { label: "MANAGE", items: [
        { href: "/admin/masters", label: "Master data", icon: "products" },
        { href: "/records/purchases", label: "Purchases", icon: "purchases" },
        { href: "/records/products", label: "Products", icon: "products" },
        { href: "/records/customers", label: "Customers", icon: "customers" },
        { href: "/records/users", label: "Users", icon: "users" },
        { href: "/records/invoices", label: "Invoices", icon: "invoices" },
        { href: "/records/payments", label: "Payments", icon: "payments" },
        { href: "/accountant/reports", label: "Reports", icon: "reports" },
        { href: "/settings", label: "Settings", icon: "settings" },
      ] },
    ],
    mobile: [
      { href: "/admin", label: "Overview", icon: "overview" },
      { href: "/records/orders", label: "Orders", icon: "orders" },
      { href: "/records/production-runs", label: "Production", icon: "production" },
      { href: "/planning", label: "Planning", icon: "planning" },
      { href: "/stock", label: "Stock", icon: "stock" },
    ],
  },
  production: {
    home: "/production",
    groups: [
      { label: "FLOOR", items: [
        { href: "/production", label: "Today", icon: "overview" },
        { href: "/records/production-runs", label: "Production runs", icon: "production", badgeKey: "production" },
        { href: "/planning", label: "Planning & alerts", icon: "planning" },
        { href: "/costing", label: "Costing", icon: "overheads" },
        { href: "/records/purchases", label: "Purchases", icon: "purchases" },
        { href: "/stock", label: "Inventory", icon: "stock" },
      ] },
      { label: "MASTER DATA", items: [
        { href: "/records/inventory-items", label: "Inventory items", icon: "products" },
        { href: "/records/bom", label: "BOM", icon: "bom" },
        { href: "/records/overheads", label: "Overheads", icon: "overheads" },
      ] },
    ],
    mobile: [
      { href: "/production", label: "Today", icon: "overview" },
      { href: "/records/production-runs", label: "Runs", icon: "production" },
      { href: "/planning", label: "Planning", icon: "planning" },
      { href: "/records/purchases", label: "Purchases", icon: "purchases" },
      { href: "/stock", label: "Stock", icon: "stock" },
    ],
  },
  accountant: {
    home: "/accountant",
    groups: [
      { label: "ACCOUNTS", items: [
        { href: "/accountant", label: "Overview", icon: "overview" },
        { href: "/records/invoices", label: "Invoices", icon: "invoices" },
        { href: "/records/payments", label: "Payments", icon: "payments" },
        { href: "/records/overheads", label: "Overheads", icon: "overheads" },
        { href: "/records/orders", label: "Orders", icon: "orders" },
      ] },
      { label: "CONTROL", items: [
        { href: "/accountant/reports", label: "Reports", icon: "reports" },
        { href: "/planning", label: "Planning & alerts", icon: "planning" },
        { href: "/costing", label: "Costing", icon: "overheads" },
        { href: "/stock", label: "Stock valuation", icon: "stock" },
        { href: "/records/audit-logs", label: "Audit trail", icon: "audit" },
      ] },
    ],
    mobile: [
      { href: "/accountant", label: "Overview", icon: "overview" },
      { href: "/records/invoices", label: "Invoices", icon: "invoices" },
      { href: "/records/payments", label: "Payments", icon: "payments" },
      { href: "/accountant/reports", label: "Reports", icon: "reports" },
      { href: "/stock", label: "Stock", icon: "stock" },
    ],
  },
  owner: {
    home: "/owner",
    groups: [
      { label: "OVERSIGHT", items: [
        { href: "/owner", label: "Owner view", icon: "overview" },
        { href: "/", label: "Full dashboard", icon: "overview" },
        { href: "/records/orders", label: "Orders", icon: "orders" },
        { href: "/records/production-runs", label: "Production", icon: "production", badgeKey: "production" },
        { href: "/planning", label: "Planning & alerts", icon: "planning" },
        { href: "/costing", label: "Costing", icon: "overheads" },
        { href: "/stock", label: "Inventory", icon: "stock" },
      ] },
      { label: "GOVERNANCE", items: [
        { href: "/records/invoices", label: "Invoices", icon: "invoices" },
        { href: "/records/payments", label: "Payments", icon: "payments" },
        { href: "/accountant/reports", label: "Reports", icon: "reports" },
        { href: "/records/users", label: "Users", icon: "users" },
        { href: "/records/audit-logs", label: "Audit trail", icon: "audit" },
        { href: "/settings", label: "Settings", icon: "settings" },
      ] },
    ],
    mobile: [
      { href: "/owner", label: "Owner", icon: "overview" },
      { href: "/records/orders", label: "Orders", icon: "orders" },
      { href: "/stock", label: "Stock", icon: "stock" },
      { href: "/records/audit-logs", label: "Audit", icon: "audit" },
    ],
  },
};
