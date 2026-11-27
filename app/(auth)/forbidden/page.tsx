import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { SignOutButton } from "@/src/components/sign-out-button";
import { getSessionUser } from "@/src/lib/auth-guards";
import { roleHome, roleLabels } from "@/src/lib/rbac";

export const dynamic = "force-dynamic";

export default async function ForbiddenPage() {
  const user = await getSessionUser();
  const home = user?.role ? roleHome[user.role] : "/login";
  return (
    <main className="auth-wrap single">
      <section className="auth-card">
        <span className="setup-icon" aria-hidden="true"><ShieldAlert size={20} /></span>
        <h1 style={{ marginTop: "16px" }}>This area is outside your role</h1>
        <p className="subtitle">{user?.role ? `You are signed in as ${roleLabels[user.role]}.` : "Your session is no longer active."}</p>
        <div className="page-actions">
          <Link href={home} className="primary-button">Back to your workspace</Link>
          <SignOutButton />
        </div>
      </section>
    </main>
  );
}
