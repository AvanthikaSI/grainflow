export const roles = ["salesman", "admin", "production", "accountant", "owner"] as const;

export type Role = (typeof roles)[number];

export const roleLabels: Record<Role, string> = {
  salesman: "Salesman",
  admin: "Admin",
  production: "Production",
  accountant: "Accountant",
  owner: "Owner",
};

export const roleHome: Record<Role, string> = {
  salesman: "/salesman",
  admin: "/admin",
  production: "/production",
  accountant: "/accountant",
  owner: "/owner",
};

const allRoles: readonly Role[] = roles;
const operationsTeam: readonly Role[] = ["admin", "production"];
const productionViewers: readonly Role[] = ["admin", "production", "owner"];
const financeTeam: readonly Role[] = ["admin", "accountant", "owner"];
const readOnlyTeam: readonly Role[] = ["admin", "accountant", "owner"];

export const permissions = {
  "dashboard.read": allRoles,

  "chat.read": allRoles,
  "chat.write": allRoles,

  "users.read": ["admin", "owner"],
  "users.create": ["admin"],
  "users.update": ["admin"],
  "users.delete": ["admin"],

  "products.read": allRoles,
  "products.create": ["admin"],
  "products.update": ["admin"],
  "products.delete": ["admin"],

  "customers.read": ["salesman", "admin", "accountant", "owner"],
  "customers.create": ["admin"],
  "customers.update": ["admin"],
  "customers.delete": ["admin"],

  "suppliers.read": ["admin", "production", "accountant", "owner"],
  "suppliers.create": ["admin"],
  "suppliers.update": ["admin"],
  "suppliers.delete": ["admin"],

  "inventory-items.read": allRoles,
  "inventory-items.create": ["admin", "production"],
  "inventory-items.update": ["admin", "production"],
  "inventory-items.delete": ["admin"],

  "bom.read": ["admin", "production", "accountant", "owner"],
  "bom.create": operationsTeam,
  "bom.update": operationsTeam,
  "bom.delete": ["admin"],

  "purchases.read": ["admin", "production", "accountant", "owner"],
  "purchases.create": operationsTeam,
  "purchases.update": [],
  "purchases.delete": [],

  "production-runs.read": ["admin", "production", "accountant", "owner"],
  "production-runs.create": operationsTeam,
  "production-runs.update": [],
  "production-runs.delete": [],
  "production-runs.reverse": operationsTeam,

  "costing.read": ["admin", "production", "accountant", "owner"],

  "reports.read": readOnlyTeam,
  "reports.export": readOnlyTeam,
  "tally.export": ["admin", "accountant", "owner"],
  "planning.read": ["admin", "production", "accountant", "owner"],

  "orders.read": ["salesman", "admin", "accountant", "owner"],
  "orders.create": ["salesman", "admin"],
  "visits.read": ["salesman", "admin", "accountant", "owner"],
  "visits.create": ["salesman", "admin"],
  "visits.update": [],
  "visits.delete": [],
  "orders.update": ["admin"],
  "orders.delete": [],
  "orders.approve": ["admin"],
  "orders.reject": ["admin"],

  "invoices.read": ["salesman", "admin", "accountant", "owner"],
  "invoices.create": [],
  "invoices.update": [],
  "invoices.delete": [],
  "invoices.cancel": ["admin"],
  "invoices.einvoice": ["admin", "accountant"],

  "dispatches.read": ["salesman", "admin", "accountant", "owner"],
  "dispatches.create": ["admin"],
  "dispatches.update": [],
  "dispatches.delete": [],

  "payments.read": financeTeam,
  "payments.create": ["admin", "accountant"],
  "payments.update": ["admin", "accountant"],
  "payments.delete": [],

  "overheads.read": ["admin", "production", "accountant", "owner"],
  "overheads.create": ["admin", "production", "accountant"],
  "overheads.update": ["admin", "accountant"],
  "overheads.delete": [],

  "audit-logs.read": ["admin", "accountant", "owner"],
  "audit-logs.create": [],
  "audit-logs.update": [],
  "audit-logs.delete": [],

  "stock-ledger.read": allRoles,
  "stock-ledger.create": [],
  "stock-ledger.update": [],
  "stock-ledger.delete": [],

  "stock-balances.read": allRoles,
  "stock-balances.create": [],
  "stock-balances.update": [],
  "stock-balances.delete": [],

  "stock-batches.read": allRoles,
  "stock-batches.create": [],
  "stock-batches.update": [],
  "stock-batches.delete": [],

  "credit-notes.read": financeTeam,
  "credit-notes.create": [],
  "credit-notes.update": [],
  "credit-notes.delete": [],

  "reversal-entries.read": ["admin", "production", "accountant", "owner"],
  "reversal-entries.create": [],
  "reversal-entries.update": [],
  "reversal-entries.delete": [],

  "price-list.read": ["salesman", "admin", "accountant", "owner"],
  "price-list.create": ["admin"],
  "price-list.update": ["admin"],
  "price-list.delete": ["admin"],

  "settings.read": ["admin", "production", "accountant", "owner"],
  "settings.update": ["admin"],

  "stock.read": allRoles,
  "stock.reconcile": ["admin", "production"],

  "health.read": allRoles,
} as const;

export type Permission = keyof typeof permissions;

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (roles as readonly string[]).includes(value);
}

export function hasRole(role: unknown, allowed: readonly Role[]) {
  return isRole(role) && allowed.includes(role);
}

export function permissionRoles(permission: string): readonly Role[] {
  return permissions[permission as Permission] ?? [];
}

export function canAccess(role: unknown, permission: string) {
  return hasRole(role, permissionRoles(permission));
}

export function canWriteResource(role: unknown, resource: string) {
  return canAccess(role, `${resource}.create`) || canAccess(role, `${resource}.update`);
}

export function actionPermission(resource: string, label: string) {
  const key = label.toLowerCase();
  if (resource === "orders" && key === "approve") return "orders.approve";
  if (resource === "orders" && key === "reject") return "orders.reject";
  if (resource === "production-runs" && key === "reverse") return "production-runs.reverse";
  if (resource === "invoices" && key === "cancel") return "invoices.cancel";
  return "";
}

export function pageRoles(pathname: string): readonly Role[] {
  if (pathname.startsWith("/admin")) return ["admin", "owner"];
  if (pathname.startsWith("/salesman")) return ["salesman"];
  if (pathname.startsWith("/production")) return [...productionViewers];
  if (pathname.startsWith("/accountant")) return [...readOnlyTeam];
  if (pathname.startsWith("/owner")) return ["owner"];
  if (pathname.startsWith("/costing")) return permissions["costing.read"];
  if (pathname.startsWith("/planning")) return permissions["planning.read"];
  if (pathname.startsWith("/settings")) return permissions["settings.read"];
  if (pathname.startsWith("/records/users")) return permissions["users.read"];
  if (pathname.startsWith("/records")) return allRoles;
  return allRoles;
}
