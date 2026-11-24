import type { ReactNode } from "react";
import { RoleLayout } from "@/src/components/role-layout";

export const dynamic = "force-dynamic";

export default function OwnerLayout({ children }: { children: ReactNode }) {
  return <RoleLayout role="owner" pathname="/owner">{children}</RoleLayout>;
}
