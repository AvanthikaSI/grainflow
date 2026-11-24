import type { ReactNode } from "react";
import { RoleLayout } from "@/src/components/role-layout";

export const dynamic = "force-dynamic";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <RoleLayout role="admin" pathname="/admin">{children}</RoleLayout>;
}
