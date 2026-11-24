import type { ReactNode } from "react";
import { RoleLayout } from "@/src/components/role-layout";

export const dynamic = "force-dynamic";

export default function ProductionLayout({ children }: { children: ReactNode }) {
  return <RoleLayout role="production" pathname="/production">{children}</RoleLayout>;
}
