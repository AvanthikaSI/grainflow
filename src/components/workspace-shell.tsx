"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/src/components/app-shell";
import { roleNavigation } from "@/src/lib/navigation";
import { canAccess, type Role } from "@/src/lib/rbac";

export function WorkspaceShell({
  children,
  counts,
  workspaceName,
  userName,
  userEmail,
  role,
}: {
  children: ReactNode;
  counts: { orders: number; production: number };
  workspaceName: string;
  userName: string;
  userEmail?: string;
  role: Role;
}) {
  return (
    <AppShell
      counts={counts}
      workspaceName={workspaceName}
      userName={userName}
      userEmail={userEmail}
      role={role}
      rootHref={roleNavigation[role].home}
      traceHref={canAccess(role, "audit-logs.read") ? "/records/audit-logs" : "/stock"}
    >
      {children}
    </AppShell>
  );
}
