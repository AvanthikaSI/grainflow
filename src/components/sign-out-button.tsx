"use client";

import { signOut } from "next-auth/react";
import { LogOut } from "lucide-react";

export function SignOutButton({ compact = false }: { compact?: boolean }) {
  return (
    <button className={compact ? "sign-out compact" : "sign-out"} onClick={() => void signOut({ callbackUrl: "/login" })}>
      <LogOut size={compact ? 15 : 16} />
      {compact ? null : <span>Sign out</span>}
    </button>
  );
}
