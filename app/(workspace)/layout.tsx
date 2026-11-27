import type { ReactNode } from "react";
import { WorkspaceShell } from "@/src/components/workspace-shell";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { isDatabaseConfigured } from "@/src/lib/db";
import { getSettings } from "@/src/lib/settings";
import { getNavigationCounts } from "@/src/services/dashboard.service";
import { roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const user = await requirePageAccess("/");
  const role = user.role ?? "admin";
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
    <WorkspaceShell
      counts={counts}
      workspaceName={workspaceName}
      userName={user.name ?? roleLabels[role]}
      userEmail={user.email ?? ""}
      role={role}
    >
      {children}
    </WorkspaceShell>
  );
}
