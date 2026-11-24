import type { ReactNode } from "react";
import { RoleLayout } from "@/src/components/role-layout";

export const dynamic = "force-dynamic";

export default function SalesmanLayout({ children }: { children: ReactNode }) {
  return <RoleLayout role="salesman" pathname="/salesman">{children}</RoleLayout>;
}
