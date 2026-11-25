"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Pencil, Plus, RefreshCw, RotateCcw, Search, Trash2, X } from "lucide-react";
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
const masterResources = ["products", "customers", "suppliers", "inventory-items", "bom", "price-list"];
const units = ["g", "kg", "ml", "L", "piece", "packet", "carton"];

function today() {
  return new Date().toISOString().slice(0, 10);
}

function idValue(value: unknown) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "object") {
    const doc = value as Record<string, unknown>;
    return String(doc._id ?? "");
  }
  return String(value);
}

function optionLabel(doc: OptionDoc, key?: string) {
  const value = getNestedValue(doc, key ?? "name") ?? doc.name ?? doc.invoiceNumber ?? doc._id;
  if (value && typeof value === "object") {
    const nested = value as Record<string, unknown>;
    return String(nested.name ?? nested.invoiceNumber ?? nested.sku ?? nested._id ?? doc._id);
  }
  return String(value);
}

function lineResource(field: FieldConfig) {
  return field.optionsResource ?? (field.lineMode === "order" ? "products" : "inventory-items");
}

function initialValue(field: FieldConfig): unknown {
  if (field.type === "lines") return [];
  if (field.type === "packSize") return { value: "", unit: "g" };
  if (field.type === "json") return field.key === "overheads" ? "[]" : "{}";
  if (field.type === "date") return today();
  if (field.type === "boolean") return true;
  if (field.type === "select" && field.options?.length) return field.options[0];
  return "";
}

function blankForm(config: ResourceConfig) {
  return Object.fromEntries(config.fields.map((field) => [field.key, initialValue(field)]));
}

function formFromRow(config: ResourceConfig, row: Row) {
  const form: Record<string, unknown> = {};
  for (const field of config.fields) {
    const raw = getNestedValue(row, field.key);
    if (field.type === "lines") {
      form[field.key] = Array.isArray(raw) ? raw.map((line) => {
        const item = line && typeof line === "object" ? line as Record<string, unknown> : {};
        return {
          itemId: idValue(item.itemId ?? item.productId),
          qty: String(item.qty ?? item.qtyPerBatch ?? ""),
          unit: String(item.unit ?? "g"),
          rate: item.ratePaisa !== undefined
            ? (Number(item.ratePaisa) / 100).toFixed(2)
            : item.unitPricePaisa !== undefined ? (Number(item.unitPricePaisa) / 100).toFixed(2) : "",
          batchNumber: String(item.batchNumber ?? ""),
          expiryDate: item.expiryDate ? new Date(String(item.expiryDate)).toISOString().slice(0, 10) : "",
        };
      }) : [];
      continue;
    }
    if (field.type === "date") {
      form[field.key] = raw ? new Date(String(raw)).toISOString().slice(0, 10) : "";
      continue;
    }
    if (field.type === "boolean") {
      form[field.key] = Boolean(raw);
      continue;
    }
    if (field.type === "packSize") {
      const pack = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      form[field.key] = { value: String(pack.value ?? ""), unit: String(pack.unit ?? "g") };
      continue;
    }
    if (field.type === "json") {
      form[field.key] = typeof raw === "string" ? raw : JSON.stringify(raw ?? (field.key === "overheads" ? [] : {}));
      continue;
    }
    form[field.key] = field.type === "password" ? "" : raw === undefined || raw === null ? "" : idValue(raw);
  }
  return form;
}

export function ResourceWorkspace({ resource, canCreate, canEdit = false, canDelete, allowedActions, workspaceBase = "/records", focusId }: {
  resource: string;
  canCreate: boolean;
  canEdit?: boolean;
  canDelete: boolean;
  allowedActions: string[];
  workspaceBase?: string;
  focusId?: string;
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadRows = useCallback(async () => {
    if (!config) return;
    setLoading(true);
    try {
      const query = [search ? `q=${encodeURIComponent(search)}` : "", focusId ? `recordId=${encodeURIComponent(focusId)}` : ""].filter(Boolean).join("&");
      const result = await apiFetch<{ data: Row[]; pagination: { total: number } }>(`/api/${resource}?limit=100${query ? `&${query}` : ""}`);
      setRows(result.data);
      setTotal(result.pagination.total);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load records");
    } finally {
      setLoading(false);
    }
  }, [config, focusId, resource, search]);

  const loadOptions = useCallback(async () => {
    if (!config) return;
    const resources = new Set<string>();
    for (const field of config.fields) {
      if (field.optionsResource) resources.add(field.optionsResource);
      if (field.type === "lines") resources.add(lineResource(field));
    }
    await Promise.all(Array.from(resources).map(async (name) => {
      try {
        const result = await apiFetch<{ data: OptionDoc[] }>(`/api/${name}?limit=200`);
        setOptions((current) => ({ ...current, [name]: result.data }));
      } catch {
        setOptions((current) => ({ ...current, [name]: [] }));
      }
    }));
  }, [config]);

  useEffect(() => {
    setForm(config ? blankForm(config) : {});
    setShowForm(false);
    setEditingId(null);
    setError("");
    void loadRows();
    void loadOptions();
  }, [config, loadRows, loadOptions]);

  const openCreate = () => {
    if (!config) return;
    setForm(blankForm(config));
    setEditingId(null);
    setShowForm((current) => !current);
    setError("");
  };

  const openEdit = (row: Row) => {
    if (!config) return;
    setForm(formFromRow(config, row));
    setEditingId(String(row._id));
    setShowForm(true);
    setError("");
  };

  const submit = async () => {
    if (!config) return;
    setSaving(true);
    setError("");
    try {
      const body = buildBody(config, form);
      if (editingId) {
        await apiFetch(`/api/${resource}/${editingId}`, { method: "PUT", body: JSON.stringify(body) });
        setMessage("Record updated");
      } else {
        await apiFetch(`/api/${resource}`, { method: "POST", body: JSON.stringify(body) });
        setMessage(`${config.title.replace(/s$/, "")} created`);
      }
      setShowForm(false);
      setEditingId(null);
      setForm(blankForm(config));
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

  const setActive = async (id: string, isActive: boolean) => {
    setError("");
    try {
      await apiFetch(`/api/${resource}/${id}`, { method: "PUT", body: JSON.stringify({ isActive }) });
      setMessage(isActive ? "Record enabled" : "Record disabled");
      await loadRows();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update record");
    }
  };

  const clearFocus = () => {
    router.replace(`${workspaceBase}/${resource}`);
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
          <select className="select-control resource-select" value={resource} onChange={(event) => router.push(`${workspaceBase}/${event.target.value}`)}>
            {(workspaceBase === "/admin/masters" ? masterResources : resourceOrder).filter((name) => resourceConfigs[name]).map((name) => <option key={name} value={name}>{resourceConfigs[name]?.title ?? name}</option>)}
          </select>
          {!config.readOnly && canCreate ? <button className="primary-button" onClick={openCreate}><Plus size={17} /> {showForm && !editingId ? "Close form" : "New record"}</button> : null}
        </div>
      </div>

      {error ? <div className="inline-error">{error}</div> : null}
      {message ? <div className="inline-success"><Check size={15} /> {message}<button onClick={() => setMessage("")}><X size={14} /></button></div> : null}
      {focusId ? <div className="inline-success"><Check size={15} /> Showing source record <span className="mono">{focusId.slice(-8)}</span><button onClick={clearFocus}>Show all</button></div> : null}

      {showForm && (canCreate || canEdit) ? (
        <section className="panel form-panel">
          <div className="panel-header"><div><p className="eyebrow">{editingId ? "EDIT RECORD" : "NEW ENTRY"}</p><h2>{editingId ? `Edit ${config.title.toLowerCase()}` : `Add ${config.title.toLowerCase()}`}</h2></div><button className="icon-button" onClick={() => setShowForm(false)}><X size={16} /></button></div>
          <div className="form-grid">
            {config.fields.map((field) => (
              <FieldInput
                key={field.key}
                field={field}
                value={getNestedValue(form, field.key)}
                options={field.type === "lines" ? options[lineResource(field)] ?? [] : field.optionsResource ? options[field.optionsResource] ?? [] : undefined}
                editing={Boolean(editingId)}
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
            <button className="primary-button" disabled={saving} onClick={() => void submit()}>{saving ? "Saving…" : "Save record"}</button>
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
                      {!config.readOnly && canEdit ? <button className="row-action muted" onClick={() => openEdit(row)}><Pencil size={13} /> Edit</button> : null}
                      {config.actions?.filter((action) => allowedActions.includes(action.label)).map((action) => (
                        <button key={action.path} className={`row-action ${action.tone ?? "muted"}`} onClick={() => void runAction(action.path, String(row._id), action.label)}>{action.label}<ChevronRight size={13} /></button>
                      ))}
                      {canEdit && row.isActive === false ? <button className="row-action" onClick={() => void setActive(String(row._id), true)}><RotateCcw size={13} /> Enable</button> : null}
                      {deletable.has(resource) && canDelete && row.isActive !== false ? <button className="row-action danger icon-only" onClick={() => void remove(String(row._id))} aria-label="Disable"><Trash2 size={14} /></button> : null}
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

function FieldInput({ field, value, options, editing, onChange }: {
  field: FieldConfig;
  value: unknown;
  options?: OptionDoc[];
  editing: boolean;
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
  if (field.type === "boolean") {
    return (
      <div className={className}>
        <label>{field.label}</label>
        <select className="select-control" value={value ? "true" : "false"} onChange={(event) => onChange(event.target.value === "true")}>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      </div>
    );
  }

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
        {field.helper ? <small>{field.helper}</small> : null}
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
        required={field.required && !(editing && field.type === "password")}
      />
      {field.paisa ? <small>Amount in rupees</small> : null}
      {field.helper ? <small>{field.helper}</small> : null}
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
  const defaultUnit = mode === "order" ? "packet" : "g";

  const update = (index: number, key: string, nextValue: string) => {
    const rows = [...value];
    rows[index] = { ...rows[index], [key]: nextValue };
    onChange(rows);
  };

  const add = () => {
    onChange([...value, { itemId: "", qty: "", unit: defaultUnit, rate: "", batchNumber: "", expiryDate: "" }]);
  };

  const removeRow = (index: number) => {
    onChange(value.filter((_, rowIndex) => rowIndex !== index));
  };

  return (
    <div className="line-editor">
      <div className={`line-header${mode === "purchase" ? " purchase-line" : ""}`}><span>{mode === "order" ? "Product" : "Item"}</span><span>Qty</span><span>Unit</span><span>{mode === "inventory" || mode === "order" || mode === "purchase" ? "Rate ₹" : " "}</span>{mode === "purchase" ? <><span>Batch no.</span><span>Expiry</span></> : null}<span /></div>
      {value.map((line, index) => (
        <div className={`line-row${mode === "purchase" ? " purchase-line" : ""}`} key={`${index}-${line.itemId}`}>
          <select className="select-control" value={line.itemId ?? ""} onChange={(event) => update(index, "itemId", event.target.value)}>
            <option value="">Select…</option>
            {relevantOptions.map((doc) => <option key={String(doc._id)} value={String(doc._id)}>{optionLabel(doc, "name")}</option>)}
          </select>
          <input className="text-control" type="number" min="0" step="any" value={line.qty ?? ""} onChange={(event) => update(index, "qty", event.target.value)} placeholder="0" />
          <select className="select-control" value={line.unit ?? defaultUnit} onChange={(event) => update(index, "unit", event.target.value)}>
            {units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </select>
          {mode === "inventory" || mode === "order" || mode === "purchase" ? (
            <input className="text-control" type="number" min="0" step="0.01" value={line.rate ?? ""} onChange={(event) => update(index, "rate", event.target.value)} placeholder="0" />
          ) : <span />}
          {mode === "purchase" ? (
            <>
              <input className="text-control" value={line.batchNumber ?? ""} onChange={(event) => update(index, "batchNumber", event.target.value)} placeholder="Batch" />
              <input className="text-control" type="date" value={line.expiryDate ?? ""} onChange={(event) => update(index, "expiryDate", event.target.value)} />
            </>
          ) : null}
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
    if (raw === undefined || raw === null || raw === "" || (Array.isArray(raw) && !raw.length)) {
      if (field.nullable && raw !== undefined) setNestedValue(body, field.key, null);
      continue;
    }

    if (field.type === "lines") {
      const lines = raw as LineDraft[];
      const normalized = lines.map((line) => {
        const qty = Number(line.qty ?? 0);
        if (field.lineMode === "inventory" || field.lineMode === "purchase") {
          return {
            itemId: line.itemId,
            qty,
            unit: line.unit || "g",
            ratePaisa: paisaFromRupees(Number(line.rate ?? 0)),
            ...(line.batchNumber ? { batchNumber: line.batchNumber } : {}),
            ...(line.expiryDate ? { expiryDate: new Date(`${line.expiryDate}T00:00:00.000Z`).toISOString() } : {}),
          };
        }
        if (field.lineMode === "order") {
          return { productId: line.itemId, qty, unitPricePaisa: paisaFromRupees(Number(line.rate ?? 0)) };
        }
        if (field.lineMode === "bom") {
          return { itemId: line.itemId, qtyPerBatch: qty, unit: line.unit || "g" };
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
    if (field.type === "boolean") {
      setNestedValue(body, field.key, Boolean(raw));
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
