import { redirect } from "next/navigation";
import { AppError } from "@/src/lib/apiError";
import { getServerAuthSession } from "@/src/lib/auth";
import { canAccess, pageRoles, type Role } from "@/src/lib/rbac";

export type SessionUser = {
  id: string;
  name?: string | null;
  email?: string | null;
  role?: Role;
};

export async function requireApiAccess(permission: string): Promise<SessionUser> {
  const session = await getServerAuthSession();
  if (!session?.user?.id) throw new AppError(401, "Authentication required");
  if (!canAccess(session.user.role, permission)) throw new AppError(403, "You do not have access to this action");
  return session.user;
}

export async function requirePageAccess(pathname: string): Promise<SessionUser> {
  const session = await getServerAuthSession();
  if (!session?.user?.id) redirect(`/login?callbackUrl=${encodeURIComponent(pathname)}`);
  if (!session.user.role || !pageRoles(pathname).includes(session.user.role)) redirect("/forbidden");
  return session.user;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getServerAuthSession();
  return session?.user?.id ? session.user : null;
}
