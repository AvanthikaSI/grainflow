"use client";

import { useState } from "react";
import { getSession, signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ArrowRight, Factory, LockKeyhole, ShieldCheck } from "lucide-react";
import { roleHome } from "@/src/lib/rbac";

export function LoginForm({ callbackUrl, initialError }: { callbackUrl?: string; initialError?: string }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError ?? "");
  const [loading, setLoading] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    const result = await signIn("credentials", { identifier, password, redirect: false });
    if (result?.error) {
      setError("Email/username or password is incorrect.");
      setLoading(false);
      return;
    }
    const session = await getSession();
    const role = session?.user?.role;
    router.push(callbackUrl || (role ? roleHome[role] : "/"));
    router.refresh();
  };

  return (
    <main className="auth-wrap">
      <section className="auth-card">
        <div className="auth-brand"><span className="brand-mark"><Factory size={18} /></span><span>grainflow</span></div>
        <p className="eyebrow">SECURE WORKSPACE</p>
        <h1>Sign in to your factory</h1>
        <p className="subtitle">Use the account created for your role by an administrator.</p>

        {error ? <div className="inline-error">{error}</div> : null}

        <form onSubmit={submit} className="auth-form">
          <div className="field">
            <label htmlFor="identifier">Email or username</label>
            <input id="identifier" className="text-control" value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" required />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input id="password" className="text-control" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
          </div>
          <button className="primary-button auth-submit" type="submit" disabled={loading}>
            {loading ? "Signing in…" : "Sign in"} <ArrowRight size={16} />
          </button>
        </form>

        <div className="auth-note"><LockKeyhole size={15} /><span>Session expires automatically after 8 hours.</span></div>
        <div className="auth-note"><ShieldCheck size={15} /><span>No demo credentials are bundled with the application.</span></div>
      </section>
      <section className="auth-aside">
        <div><p className="eyebrow">ORDER TO AUDIT</p><h2>One factory, every handoff traceable.</h2></div>
        <ul>
          <li><span>01</span> Purchase and production ledgers</li>
          <li><span>02</span> Role-scoped sales and finance workflows</li>
          <li><span>03</span> GST invoices and audit history</li>
        </ul>
      </section>
    </main>
  );
}
