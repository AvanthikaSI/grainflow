import type { ReactNode } from "react";
import { RoleLayout } from "@/src/components/role-layout";

export const dynamic = "force-dynamic";

export default function AccountantLayout({ children }: { children: ReactNode }) {
  return <RoleLayout role="accountant" pathname="/accountant">{children}</RoleLayout>;
}
