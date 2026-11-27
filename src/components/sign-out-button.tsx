"use client";

import { signOut } from "next-auth/react";
import { LogOut } from "lucide-react";
import { useConfirm } from "@/src/components/confirm-dialog";

export function SignOutButton({ compact = false }: { compact?: boolean }) {
  const confirm = useConfirm();

  const signOutWithConfirmation = async () => {
    const accepted = await confirm({
      title: "Sign out of Grainflow?",
      description: "Any unsaved changes on this page will be lost. You can sign back in at any time.",
      confirmLabel: "Sign out",
      tone: "danger",
    });
    if (accepted) await signOut({ callbackUrl: "/login" });
  };

  return (
    <button
      type="button"
      className={compact ? "sign-out compact" : "sign-out"}
      onClick={() => void signOutWithConfirmation()}
      aria-label={compact ? "Sign out" : undefined}
      title={compact ? "Sign out" : undefined}
    >
      <LogOut size={compact ? 15 : 16} aria-hidden="true" />
      {compact ? null : <span>Sign out</span>}
    </button>
  );
}
