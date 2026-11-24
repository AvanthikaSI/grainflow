import { SettingsForm } from "@/src/components/settings-form";
import { requirePageAccess } from "@/src/lib/auth-guards";
import { canAccess } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requirePageAccess("/settings");
  return <SettingsForm canEdit={canAccess(user.role, "settings.update")} />;
}
