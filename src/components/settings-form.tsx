"use client";

import { useEffect, useState } from "react";
import { Check, Save, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { indianStateNames } from "@/src/lib/indian-states";

type Settings = {
  factoryName?: string;
  ownerName?: string;
  homeState?: string;
  factoryGstin?: string;
  lowStockThresholdPct?: number | "";
};

const fields: Array<{ key: keyof Settings; label: string; type: string; helper?: string; options?: string[]; placeholder?: string }> = [
  { key: "factoryName", label: "Factory name", type: "text", helper: "Shown as the workspace name.", placeholder: "Grainflow Foods Pvt Ltd…" },
  { key: "ownerName", label: "Owner name", type: "text", placeholder: "Factory owner name…" },
  { key: "homeState", label: "Home state", type: "select", options: indianStateNames, helper: "Used to choose CGST/SGST or IGST on invoices." },
  { key: "factoryGstin", label: "Factory GSTIN", type: "text", helper: "15 characters with a valid checksum.", placeholder: "33AABCG1234F1Z5…" },
  { key: "lowStockThresholdPct", label: "Low-stock threshold (%)", type: "number", helper: "Applied to average finished-goods output.", placeholder: "25…" },
];

export function SettingsForm({ canEdit }: { canEdit: boolean }) {
  const [values, setValues] = useState<Settings>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<Settings>("/api/settings").then(setValues).catch((caught) => {
      setError(caught instanceof Error ? caught.message : "Unable to load settings");
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = { ...values };
      for (const [key, value] of Object.entries(payload)) {
        if (value === "" && key !== "factoryGstin") delete payload[key];
      }
      if (payload.lowStockThresholdPct === undefined || payload.lowStockThresholdPct === "") delete payload.lowStockThresholdPct;
      else payload.lowStockThresholdPct = Number(payload.lowStockThresholdPct);
      const saved = await apiFetch<Settings>("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
      setValues(saved);
      setMessage("Settings saved");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <h1>Settings</h1>
          <p className="subtitle">Factory profile and GST context. These values drive invoices and dashboard alerts.</p>
        </div>
        <div className="heading-actions">
          {canEdit ? (
            <button type="button" className="primary-button" onClick={() => void save()} disabled={saving}>
              <Save size={16} aria-hidden="true" /> {saving ? "Saving…" : "Save changes"}
            </button>
          ) : (
            <span className="soft-pill"><ShieldCheck size={14} aria-hidden="true" /> Read-only access</span>
          )}
        </div>
      </div>

      {error ? <div className="inline-error" role="alert">{error}</div> : null}
      {message ? <div className="inline-success" role="status" aria-live="polite"><Check size={15} aria-hidden="true" /> {message}</div> : null}

      <section className="panel settings-panel">
        <div className="panel-header">
          <h2>Business details</h2>
          <span className="soft-pill"><ShieldCheck size={14} aria-hidden="true" /> Stored in database</span>
        </div>
        <div className="form-grid">
          {fields.map((field) => {
            const id = `setting-${String(field.key)}`;
            return (
              <div className="field" key={String(field.key)}>
                <label htmlFor={id}>{field.label}</label>
                {field.options ? (
                  <select
                    id={id}
                    className="select-control"
                    value={String(values[field.key] ?? "")}
                    onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                    disabled={!canEdit}
                  >
                    <option value="">Select state…</option>
                    {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                ) : (
                  <input
                    id={id}
                    className="text-control"
                    type={field.type}
                    inputMode={field.type === "number" ? "decimal" : undefined}
                    spellCheck={field.key === "factoryGstin" ? false : undefined}
                    autoCapitalize={field.key === "factoryGstin" ? "characters" : undefined}
                    placeholder={field.placeholder}
                    value={String(values[field.key] ?? "")}
                    onChange={(event) => setValues((current) => ({
                      ...current,
                      [field.key]: field.key === "factoryGstin" ? event.target.value.toUpperCase() : event.target.value,
                    }))}
                    disabled={!canEdit}
                  />
                )}
                {field.helper ? <small>{field.helper}</small> : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel settings-panel">
        <div className="panel-header"><h2>Ledger policy</h2></div>
        <div className="policy-list">
          <div><span className="policy-icon" aria-hidden="true"><ShieldCheck size={17} /></span><div><strong>Ledger-first stock</strong><p>Balances are calculated from entries, never edited directly.</p></div></div>
          <div><span className="policy-icon" aria-hidden="true"><ShieldCheck size={17} /></span><div><strong>Immutable source links</strong><p>Every movement points to the purchase, run, or dispatch that caused it.</p></div></div>
          <div><span className="policy-icon" aria-hidden="true"><ShieldCheck size={17} /></span><div><strong>Automatic audit trail</strong><p>Creates, updates, and cancellations are recorded with before and after snapshots.</p></div></div>
        </div>
      </section>
    </main>
  );
}
