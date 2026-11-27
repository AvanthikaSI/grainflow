import { LoginForm } from "@/src/components/login-form";
import benchmark from "@/scripts/data/benchmark.json";
import { isRole, roleLabels, type Role } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

const demoDescriptions: Record<Role, string> = {
  salesman: "Create and track territory-scoped customer orders.",
  admin: "Manage factory records, approvals and configuration.",
  production: "Review plans, material availability and production runs.",
  accountant: "Review invoices, collections, reports and audit history.",
  owner: "Read-only oversight of operations and financial signals.",
};

const demoTabLabels: Record<Role, string> = {
  salesman: "Sales",
  admin: "Admin",
  production: "Production",
  accountant: "Finance",
  owner: "Owner",
};

const compactDemoTabLabels: Record<Role, string> = {
  salesman: "S·",
  admin: "Admin",
  production: "Prod.",
  accountant: "Fin.",
  owner: "Owner",
};

export default function LoginPage({ searchParams }: { searchParams: { callbackUrl?: string; error?: string } }) {
  const message = searchParams.error === "CredentialsSignin" ? "The supplied credentials were not recognised." : undefined;
  const productionDemoPassword = process.env.DEMO_LOGIN_PASSWORD?.trim();
  const demoLoginEnabled = process.env.NODE_ENV !== "production" || process.env.DEMO_LOGIN_ENABLED === "true";
  const demoPassword = process.env.NODE_ENV === "production"
    ? productionDemoPassword || process.env.SEED_PASSWORD?.trim() || benchmark.defaultPassword
    : process.env.DEMO_LOGIN_PASSWORD?.trim() || process.env.SEED_PASSWORD?.trim() || benchmark.defaultPassword;
  const demoAccounts = demoLoginEnabled
    ? benchmark.users.flatMap((user) => {
      if (!isRole(user.role)) return [];
      const roleLabel = roleLabels[user.role];
      const territoryParts = user.territory?.split(/\s+/) ?? [];
      const territoryCode = territoryParts.length === 1
        ? territoryParts[0].slice(0, 2).toUpperCase()
        : territoryParts.map((part) => part[0]).join("").toUpperCase();
      return [{
        email: user.email,
        name: user.name,
        role: user.role,
        roleLabel: user.territory ? `${roleLabel} · ${user.territory}` : roleLabel,
        tabLabel: territoryCode && user.role === "salesman"
          ? `${demoTabLabels[user.role]} ${territoryCode}`
          : demoTabLabels[user.role],
        compactTabLabel: territoryCode && user.role === "salesman"
          ? `${compactDemoTabLabels[user.role]}${territoryCode}`
          : compactDemoTabLabels[user.role],
        description: demoDescriptions[user.role],
      }];
    })
    : [];

  return (
    <LoginForm
      callbackUrl={searchParams.callbackUrl}
      initialError={message}
      demoAccounts={demoAccounts}
      demoPassword={demoPassword}
    />
  );
}
