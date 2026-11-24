"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount, paisaFromRupees } from "@/src/lib/money";
import {
  getNestedValue, resourceConfigs, resourceOrder, setNestedValue,
  type FieldConfig, type LineMode, type ResourceConfig,
} from "@/src/lib/resource-config";
import { formatCell } from "@/src/components/ui";

type Row = Record<string, unknown>;
type OptionDoc = Record<string, unknown> & { _id: string };
type LineDraft = Record<string, string>;

const deletable = new Set(["users", "products", "customers", "suppliers", "inventory-items", "bom"]);
const units = ["g", "kg", "ml", "L", "piece", "packet", "carton"];

function today() {
  return new Date().toISOString().slice(0, 10);
}

function optionLabel(doc: OptionDoc, key?: string) {
  const value = getNestedValue(doc, key ?? "name") ?? doc.name ?? doc.invoiceNumber ?? doc._id;
  return String(value);
}

function initialValue(field: FieldConfig): unknown {
  if (field.type === "lines") return [];
  if (field.type === "packSize") return { value: "", unit: "g" };
  if (field.type === "json") return field.key === "overheads" ? "[]" : "{}";
  if (field.type === "date") return today();
  if (field.type === "select" && field.options?.length) return field.options[0];
  return "";
}

export function ResourceWorkspace({ resource, canCreate, canDelete, allowedActions }: {
  resource: string;
  canCreate: boolean;
  canDelete: boolean;
  allowedActions: string[];
}) {
  const router = useRouter();
  const config: ResourceConfig | undefined = resourceConfigs[resource];
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [options, setOptions] = useState<Record<string, OptionDoc[]>>({});
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadRows = useCallback(async () => {
    if (!config) return;
    setLoading(true);
    try {
      const query = search ? `&q=${encodeURIComponent(search)}` : "";
      const result = await apiFetch<{ data: Row[]; pagination: { total: number } }>(`/api/${resource}?limit=100${query}`);
      setRows(result.data);
      setTotal(result.pagination.total);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load records");
    } finally {
      setLoading(false);
    }
  }, [config, resource, search]);

  const loadOptions = useCallback(async () => {
    if (!config) return;
    const resources = Array.from(new Set(config.fields.map((field) => field.optionsResource).filter(Boolean))) as string[];
    await Promise.all(resources.map(async (name) => {
      try {
        const result = await apiFetch<{ data: OptionDoc[] }>(`/api/${name}?limit=100`);
        setOptions((current) => ({ ...current, [name]: result.data }));
      } catch {
        setOptions((current) => ({ ...current, [name]: [] }));
      }
    }));
  }, [config]);

  useEffect(() => {
    setForm(config ? Object.fromEntries(config.fields.map((field) => [field.key, initialValue(field)])) : {});
    setShowForm(false);
    setError("");
    void loadRows();
    void loadOptions();
  }, [config, loadRows, loadOptions]);

  const submit = async () => {
    if (!config) return;
    setSaving(true);
    setError("");
    try {
      const body = buildBody(config, form);
      await apiFetch(`/api/${resource}`, { method: "POST", body: JSON.stringify(body) });
      setMessage(`${config.title.replace(/s$/, "")} created`);
      setShowForm(false);
      setForm(Object.fromEntries(config.fields.map((field) => [field.key, initialValue(field)])));
      await loadRows();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save record");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setError("");
    try {
      await apiFetch(`/api/${resource}/${id}`, { method: "DELETE" });
      setMessage("Record disabled");
      await loadRows();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to disable record");
    }
  };

  const runAction = async (path: string, id: string, label: string) => {
    if (label !== "Approve" && !window.confirm(`${label} this record?`)) return;
    setError("");
    try {
      await apiFetch(path.replace("{id}", id), { method: "POST", body: "{}" });
      setMessage(`${label} completed`);
      await loadRows();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `${label} failed`);
    }
  };

  if (!config) {
    return <main className="page-wrap"><div className="setup-banner"><strong>Unknown workspace</strong><p>Choose a valid record type.</p></div></main>;
  }

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <p className="eyebrow">DATA WORKSPACE</p>
          <h1>{config.title}</h1>
          <p className="subtitle">{config.description}</p>
        </div>
        <div className="heading-actions">
          <select className="select-control resource-select" value={resource} onChange={(event) => router.push(`/records/${event.target.value}`)}>
            {resourceOrder.map((name) => <option key={name} value={name}>{resourceConfigs[name]?.title ?? name}</option>)}
          </select>
          {!config.readOnly && canCreate ? <button className="primary-button" onClick={() => setShowForm((current) => !current)}><Plus size={17} /> {showForm ? "Close form" : "New record"}</button> : null}
        </div>
      </div>

      {error ? <div className="inline-error">{error}</div> : null}
      {message ? <div className="inline-success"><Check size={15} /> {message}<button onClick={() => setMessage("")}><X size={14} /></button></div> : null}

      {showForm ? (
        <section className="panel form-panel">
          <div className="panel-header"><div><p className="eyebrow">NEW ENTRY</p><h2>Add {config.title.toLowerCase()}</h2></div><button className="icon-button" onClick={() => setShowForm(false)}><X size={16} /></button></div>
          <div className="form-grid">
            {config.fields.map((field) => (
              <FieldInput
                key={field.key}
                field={field}
                value={getNestedValue(form, field.key)}
                options={field.optionsResource ? options[field.optionsResource] ?? [] : undefined}
                onChange={(value) => {
                  const next = { ...form };
                  setNestedValue(next, field.key, value);
                  setForm(next);
                }}
              />
            ))}
          </div>
          <div className="form-actions">
            <button className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button>
            <button className="primary-button" disabled={saving} onClick={submit}>{saving ? "Saving…" : "Save record"}</button>
          </div>
        </section>
      ) : null}

      <section className="panel table-panel">
        <div className="table-toolbar">
          <div><p className="eyebrow">RECORDS</p><h2>{formatCount(total)} total</h2></div>
          <div className="toolbar-actions">
            <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void loadRows(); }} placeholder="Search records" /></label>
            <button className="icon-button" onClick={() => void loadRows()} aria-label="Refresh"><RefreshCw size={16} /></button>
          </div>
        </div>
        {loading ? <div className="loading-state">Loading records…</div> : rows.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr>{config.columns.map((column) => <th key={column.key}>{column.label}</th>)}<th /></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={String(row._id)}>
                    {config.columns.map((column) => <td key={column.key}>{formatCell(row, column)}</td>)}
                    <td className="row-actions">
                      {config.actions?.filter((action) => allowedActions.includes(action.label)).map((action) => (
                        <button key={action.path} className={`row-action ${action.tone ?? "muted"}`} onClick={() => void runAction(action.path, String(row._id), action.label)}>{action.label}<ChevronRight size={13} /></button>
                      ))}
                      {deletable.has(resource) && canDelete ? <button className="row-action danger icon-only" onClick={() => void remove(String(row._id))} aria-label="Disable"><Trash2 size={14} /></button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon"><Plus size={21} /></span>
            <div><strong>No records yet</strong><p>{config.readOnly || !canCreate ? "Records will appear here as your team works." : "Create the first record to populate this workspace."}</p></div>
          </div>
        )}
      </section>
    </main>
  );
}

function FieldInput({ field, value, options, onChange }: {
  field: FieldConfig;
  value: unknown;
  options?: OptionDoc[];
  onChange: (value: unknown) => void;
}) {
  if (field.type === "lines") {
    return <div className="field wide"><label>{field.label}</label><LineItemsEditor mode={field.lineMode ?? "inventory"} value={(value as LineDraft[]) ?? []} options={options ?? []} onChange={onChange} />{field.helper ? <small>{field.helper}</small> : null}</div>;
  }

  if (field.type === "packSize") {
    const pack = (value as { value?: string; unit?: string }) ?? {};
    return (
      <div className="field">
        <label>{field.label}</label>
        <div className="inline-fields">
          <input className="text-control" type="number" min="0" value={pack.value ?? ""} onChange={(event) => onChange({ value: event.target.value, unit: pack.unit ?? "g" })} placeholder="Value" />
          <select className="select-control" value={pack.unit ?? "g"} onChange={(event) => onChange({ value: pack.value ?? "", unit: event.target.value })}>
            {["g", "kg", "ml", "L"].map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </select>
        </div>
      </div>
    );
  }

  const className = field.wide ? "field wide" : "field";
  if (field.type === "select") {
    const valueOptions = field.options ?? options?.map((doc) => doc._id) ?? [];
    return (
      <div className={className}>
        <label>{field.label}</label>
        <select className="select-control" value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} required={field.required}>
          <option value="">Select…</option>
          {valueOptions.map((option, index) => {
            const doc = options?.[index];
            const label = doc ? optionLabel(doc, field.optionLabelKey) : option;
            const id = doc ? String(doc._id) : String(option);
            return <option key={id} value={id}>{label}</option>;
          })}
        </select>
      </div>
    );
  }

  if (field.type === "textarea" || field.type === "json") {
    return (
      <div className={className}>
        <label>{field.label}</label>
        <textarea className="text-control" rows={3} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} placeholder={field.type === "json" ? "JSON" : field.label} />
        {field.helper ? <small>{field.helper}</small> : null}
      </div>
    );
  }

  return (
    <div className={className}>
      <label>{field.label}</label>
      <input
        className="text-control"
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "password" ? "password" : "text"}
        min={field.type === "number" ? 0 : undefined}
        step={field.type === "number" && !field.paisa ? "any" : field.type === "number" ? "0.01" : undefined}
        value={String(value ?? "")}
        onChange={(event) => onChange(event.target.value)}
        required={field.required && field.type !== "password"}
      />
      {field.paisa ? <small>Amount in rupees</small> : null}
    </div>
  );
}

function LineItemsEditor({ mode, value, options, onChange }: {
  mode: LineMode;
  value: LineDraft[];
  options: OptionDoc[];
  onChange: (value: LineDraft[]) => void;
}) {
  const itemResource = mode === "order" ? "products" : "inventory-items";
  const relevantOptions = mode === "order"
    ? options
    : options.filter((option) => !option.category || option.category !== "finished_good");
  const labelKey = mode === "order" ? "name" : "name";

  const update = (index: number, key: string, nextValue: string) => {
    const rows = [...value];
    rows[index] = { ...rows[index], [key]: nextValue };
    onChange(rows);
  };

  const add = () => {
    onChange([...value, { itemId: "", qty: "", unit: mode === "order" ? "packet" : "g", rate: "" }]);
  };

  const removeRow = (index: number) => {
    onChange(value.filter((_, rowIndex) => rowIndex !== index));
  };

  return (
    <div className="line-editor">
      <div className="line-header"><span>{mode === "order" ? "Product" : "Item"}</span><span>Qty</span><span>Unit</span><span>{mode === "inventory" || mode === "order" ? "Rate ₹" : " "}</span><span /></div>
      {value.map((line, index) => (
        <div className="line-row" key={`${index}-${line.itemId}`}>
          <select className="select-control" value={line.itemId ?? ""} onChange={(event) => update(index, "itemId", event.target.value)}>
            <option value="">Select…</option>
            {relevantOptions.map((doc) => <option key={String(doc._id)} value={String(doc._id)}>{optionLabel(doc, labelKey)}</option>)}
          </select>
          <input className="text-control" type="number" min="0" step="any" value={line.qty ?? ""} onChange={(event) => update(index, "qty", event.target.value)} placeholder="0" />
          <select className="select-control" value={line.unit ?? "g"} onChange={(event) => update(index, "unit", event.target.value)}>
            {units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </select>
          {mode === "inventory" || mode === "order" ? (
            <input className="text-control" type="number" min="0" step="0.01" value={line.rate ?? ""} onChange={(event) => update(index, "rate", event.target.value)} placeholder="0" />
          ) : <span />}
          <button className="icon-button" onClick={() => removeRow(index)} aria-label="Remove line"><X size={14} /></button>
        </div>
      ))}
      <button className="add-line" onClick={add}><Plus size={15} /> Add line</button>
      <small>Options load from {itemResource} in the database.</small>
    </div>
  );
}

function buildBody(config: ResourceConfig, form: Record<string, unknown>) {
  const body: Record<string, unknown> = {};
  for (const field of config.fields) {
    const raw = getNestedValue(form, field.key);
    if (raw === undefined || raw === "" || (Array.isArray(raw) && !raw.length)) continue;

    if (field.type === "lines") {
      const lines = raw as LineDraft[];
      const normalized = lines.map((line) => {
        const qty = Number(line.qty ?? 0);
        if (field.lineMode === "inventory") {
          return { itemId: line.itemId, qty, unit: line.unit || "g", ratePaisa: paisaFromRupees(Number(line.rate ?? 0)) };
        }
        if (field.lineMode === "order") {
          return { productId: line.itemId, qty, unitPricePaisa: paisaFromRupees(Number(line.rate ?? 0)) };
        }
        return { itemId: line.itemId, qty, unit: line.unit || "g" };
      });
      setNestedValue(body, field.key, normalized);
      continue;
    }
    if (field.type === "json") {
      setNestedValue(body, field.key, JSON.parse(String(raw)));
      continue;
    }
    if (field.type === "number") {
      const numeric = Number(raw);
      setNestedValue(body, field.key, field.paisa ? paisaFromRupees(numeric) : numeric);
      continue;
    }
    if (field.type === "date") {
      setNestedValue(body, field.key, new Date(String(raw)).toISOString());
      continue;
    }
    if (field.type === "packSize") {
      const pack = raw as { value?: string; unit?: string };
      setNestedValue(body, field.key, { value: Number(pack.value ?? 0), unit: pack.unit ?? "g" });
      continue;
    }
    setNestedValue(body, field.key, raw);
  }
  return body;
}
