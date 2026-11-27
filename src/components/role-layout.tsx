import type { ReactNode } from "react";
import { RoleShell } from "@/src/components/role-shell";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { isDatabaseConfigured } from "@/src/lib/db";
import { getSettings } from "@/src/lib/settings";
import { getNavigationCounts } from "@/src/services/dashboard.service";
import { roleLabels, type Role } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export async function RoleLayout({ role, pathname, children }: { role: Role; pathname: string; children: ReactNode }) {
  const user = await requirePageAccess(pathname);
  const activeRole = user.role ?? role;
  let counts = { orders: 0, production: 0 };
  let workspaceName = "Your factory";

  if (isDatabaseConfigured()) {
    try {
      const [navigation, settings] = await Promise.all([getNavigationCounts(user), getSettings()]);
      counts = navigation;
      workspaceName = settings.factoryName ?? workspaceName;
    } catch {
      counts = { orders: 0, production: 0 };
    }
  }

  return (
    <RoleShell
      role={activeRole}
      userName={user.name ?? roleLabels[activeRole]}
      userEmail={user.email ?? ""}
      workspaceName={workspaceName}
      counts={counts}
    >
      {children}
    </RoleShell>
  );
}
