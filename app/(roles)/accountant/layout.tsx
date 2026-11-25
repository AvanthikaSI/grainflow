import type { ReactNode } from "react";
import { RoleLayout } from "@/src/components/role-layout";
import { requirePageAccess } from "@/src/lib/auth-guards";

export const dynamic = "force-dynamic";

export default async function AccountantLayout({ children }: { children: ReactNode }) {
  const user = await requirePageAccess("/accountant");
  return <RoleLayout role={user.role ?? "accountant"} pathname="/accountant">{children}</RoleLayout>;
}
