"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { getSession, signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { GrainflowLogo } from "@/src/components/grainflow-logo";
import { roleHome, type Role } from "@/src/lib/rbac";

type DemoAccount = {
  email: string;
  name: string;
  role: Role;
  roleLabel: string;
  tabLabel: string;
  compactTabLabel: string;
  description: string;
};

export function LoginForm({
  callbackUrl,
  initialError,
  demoAccounts = [],
  demoPassword,
}: {
  callbackUrl?: string;
  initialError?: string;
  demoAccounts?: DemoAccount[];
  demoPassword?: string;
}) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [selectedDemoEmail, setSelectedDemoEmail] = useState(demoAccounts[0]?.email ?? "");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError ?? "");
  const [loading, setLoading] = useState(false);
  const demoTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedDemoAccount = demoAccounts.find((account) => account.email === selectedDemoEmail);
  const selectedDemoIndex = demoAccounts.findIndex((account) => account.email === selectedDemoEmail);

  const authenticate = async (accountIdentifier: string, accountPassword: string) => {
    setLoading(true);
    setError("");
    try {
      const result = await signIn("credentials", {
        identifier: accountIdentifier,
        password: accountPassword,
        redirect: false,
      });
      if (!result?.ok || result.error) {
        setError("Email, username, or password is incorrect. Check your credentials and try again.");
        return;
      }

      const session = await getSession();
      const role = session?.user?.role;
      if (!role) {
        setError("Your sign-in could not be verified. Please try again.");
        return;
      }

      router.push(callbackUrl || roleHome[role]);
      router.refresh();
    } catch (caught) {
      console.error("Sign-in request failed", caught);
      setError("Unable to reach the sign-in service. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    await authenticate(identifier, password);
  };

  const selectDemoAccount = (account: DemoAccount) => {
    setSelectedDemoEmail(account.email);
    setIdentifier("");
    setPassword("");
    setShowPassword(false);
    setError("");
  };

  const fillDemoCredentials = () => {
    if (!selectedDemoAccount || !demoPassword) return;
    setIdentifier(selectedDemoAccount.email);
    setPassword(demoPassword);
    setError("");
  };

  const signInSelectedDemo = async () => {
    if (!selectedDemoAccount || !demoPassword) return;
    setIdentifier(selectedDemoAccount.email);
    setPassword(demoPassword);
    await authenticate(selectedDemoAccount.email, demoPassword);
  };

  const handleDemoTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!demoAccounts.length) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % demoAccounts.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + demoAccounts.length) % demoAccounts.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = demoAccounts.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    selectDemoAccount(demoAccounts[nextIndex]);
    demoTabRefs.current[nextIndex]?.focus();
  };

  return (
    <main className="auth-wrap">
      <section className="auth-card">
        <div className="auth-brand" translate="no">
          <GrainflowLogo size="hero" showTagline />
        </div>
        <h1>Sign in to your factory</h1>
        <p className="subtitle">Use your factory account or try a demo role.</p>

        {error ? <div className="inline-error" role="alert">{error}</div> : null}

        <form onSubmit={submit} className="auth-form" autoComplete="off">
          <div className="field">
            <label htmlFor="identifier">Email or username</label>
            <input
              id="identifier"
              name="identifier"
              className="text-control"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="operator@factory.in…"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input
                id="password"
                name="password"
                className="text-control"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="off"
                placeholder="Enter password…"
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
            </div>
          </div>
          <button className="primary-button auth-submit" type="submit" disabled={loading}>
            {loading ? "Signing in…" : "Sign in"} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </form>

        {demoPassword && demoAccounts.length > 0 ? (
          <section className="demo-access" aria-labelledby="demo-access-heading">
            <div className="demo-access-heading">
              <h2 id="demo-access-heading">Choose a demo role</h2>
            </div>
            <div className="demo-role-list" role="tablist" aria-label="Choose a demo role" aria-orientation="horizontal">
              {demoAccounts.map((account, index) => {
                const selected = selectedDemoEmail === account.email;
                return (
                <button
                  type="button"
                  id={`demo-role-tab-${index}`}
                  role="tab"
                  aria-controls="demo-role-panel"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  ref={(element) => { demoTabRefs.current[index] = element; }}
                  className={`demo-role-option ${selected ? "selected" : ""}`}
                  key={account.email}
                  aria-label={`${account.roleLabel} demo sign-in`}
                  title={account.roleLabel}
                  disabled={loading}
                  onClick={() => selectDemoAccount(account)}
                  onKeyDown={(event) => handleDemoTabKeyDown(event, index)}
                >
                  <span className="demo-role-full-label">{account.tabLabel}</span>
                  <span className="demo-role-compact-label">{account.compactTabLabel}</span>
                </button>
                );
              })}
            </div>
            {selectedDemoAccount ? (
              <div
                id="demo-role-panel"
                className="demo-role-panel"
                role="tabpanel"
                aria-labelledby={`demo-role-tab-${selectedDemoIndex}`}
                tabIndex={0}
                aria-live="polite"
              >
                <div className="demo-credentials">
                  <div className="demo-profile">
                    <strong>{selectedDemoAccount.name}</strong>
                    <span>{selectedDemoAccount.roleLabel}</span>
                  </div>
                  <p>{selectedDemoAccount.description}</p>
                  <dl>
                    <div><dt>Account</dt><dd>{selectedDemoAccount.email}</dd></div>
                    <div><dt>Password</dt><dd>{demoPassword}</dd></div>
                  </dl>
                </div>
                <div className="demo-actions">
                  <button
                    className="primary-button"
                    type="button"
                    disabled={loading}
                    onClick={() => void signInSelectedDemo()}
                  >
                    {loading ? "Signing in…" : "One-click sign in"} <ArrowRight size={15} aria-hidden="true" />
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={loading}
                    onClick={fillDemoCredentials}
                  >
                    Autofill credentials
                  </button>
                </div>
                <p className="demo-safety-note" role="note">
                  Demo credentials are visible. Use isolated demo data only.
                </p>
              </div>
            ) : null}
          </section>
        ) : null}

        <div className="auth-notes">
          <div className="auth-note">
            <LockKeyhole size={14} aria-hidden="true" />
            <ShieldCheck size={14} aria-hidden="true" />
            <span>8-hour sessions · role-scoped actions are audited.</span>
          </div>
        </div>
      </section>

      <aside className="auth-aside" aria-label="System overview">
        <div>
          <h2>One factory, every handoff traceable.</h2>
          <p className="auth-aside-lead">Live stock ledgers, production variance checks, GST invoicing, and immutable audit history in one workspace.</p>
        </div>
        <ul>
          <li><span>01</span> Purchase and production stock ledgers</li>
          <li><span>02</span> Role-scoped sales, dispatch, and finance</li>
          <li><span>03</span> GST invoices, e-Way bills, and audit trail</li>
        </ul>
      </aside>
    </main>
  );
}
