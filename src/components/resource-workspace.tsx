"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Pencil, Plus, RefreshCw, RotateCcw, Search, Trash2, X } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount } from "@/src/lib/money";
import {
  getNestedValue, resourceConfigs, resourceOrder, setNestedValue,
  type FieldConfig, type LineMode, type ResourceConfig,
} from "@/src/lib/resource-config";
import {
  blankForm, buildResourceBody, formFromRow,
  type LineDraft, type ResourceRow as Row,
} from "@/src/lib/resource-form";
import { formatCell } from "@/src/components/ui";
import { useConfirm } from "@/src/components/confirm-dialog";

type OptionDoc = Record<string, unknown> & { _id: string };

const deletable = new Set(["users", "products", "customers", "suppliers", "inventory-items", "bom"]);
const masterResources = ["products", "customers", "suppliers", "inventory-items", "bom", "price-list"];
const units = ["g", "kg", "ml", "L", "piece", "packet", "carton"];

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

function unitsForLine(option: OptionDoc | undefined, mode: LineMode) {
  if (mode === "order" || !option?.baseUnit) return mode === "order" ? ["packet"] : units;
  const baseUnit = String(option.baseUnit);
  const valid = baseUnit === "g"
    ? ["g", "kg"]
    : baseUnit === "ml"
      ? ["ml", "L"]
      : [baseUnit];
  if (Number(option.unitsPerCarton) > 0) valid.push("carton");
  return valid;
}


export function ResourceWorkspace({ resource, canCreate, canEdit = false, canDelete, allowedActions, accessibleResources, workspaceBase = "/records", focusId }: {
  resource: string;
  canCreate: boolean;
  canEdit?: boolean;
  canDelete: boolean;
  allowedActions: string[];
  accessibleResources?: string[];
  workspaceBase?: string;
  focusId?: string;
}) {
  const router = useRouter();
  const confirm = useConfirm();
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
      const body = buildResourceBody(config, form);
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
    if (!(await confirm({
      title: `Disable this ${config?.title ?? "record"}?`,
      description: "It will be hidden from active lists but its history is preserved.",
      confirmLabel: "Disable",
      tone: "danger",
    }))) return;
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
    if (label !== "Approve" && !(await confirm({
      title: `${label} this record?`,
      description: "This changes live application data and is recorded in the audit log.",
      confirmLabel: label,
      tone: label === "Reject" || label === "Cancel" ? "danger" : "primary",
    }))) return;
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

  const showActionsColumn = !config.readOnly && (
    (canEdit && rows.some((row) => row.isActive === false || row.isActive !== false)) ||
    (config.actions?.some((action) => allowedActions.includes(action.label)) ?? false) ||
    (deletable.has(resource) && canDelete)
  );

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <h1>{config.title}</h1>
          <p className="subtitle">{config.description}</p>
        </div>
        <div className="heading-actions">
          <select className="select-control resource-select" aria-label="Switch record type" value={resource} onChange={(event) => router.push(`${workspaceBase}/${event.target.value}`)}>
            {(accessibleResources ?? (workspaceBase === "/admin/masters" ? masterResources : resourceOrder)).filter((name) => resourceConfigs[name]).map((name) => <option key={name} value={name}>{resourceConfigs[name]?.title ?? name}</option>)}
          </select>
          {!config.readOnly && canCreate ? <button type="button" className="primary-button" onClick={openCreate}><Plus size={17} aria-hidden="true" /> {showForm && !editingId ? "Close form" : "New record"}</button> : null}
        </div>
      </div>

      {error ? <div className="inline-error" role="alert">{error}</div> : null}
      {message ? <div className="inline-success" role="status" aria-live="polite"><Check size={15} aria-hidden="true" /> {message}<button type="button" aria-label="Dismiss message" onClick={() => setMessage("")}><X size={14} aria-hidden="true" /></button></div> : null}
      {focusId ? <div className="inline-success" role="status" aria-live="polite"><Check size={15} aria-hidden="true" /> Showing source record <span className="mono">{focusId.slice(-8)}</span><button type="button" onClick={clearFocus}>Show all</button></div> : null}

      {showForm && (canCreate || canEdit) ? (
        <section className="panel form-panel">
          <div className="panel-header">
            <h2>{editingId ? `Edit ${config.title.toLowerCase()}` : `Add ${config.title.toLowerCase()}`}</h2>
            <button type="button" className="icon-button" aria-label="Close form" onClick={() => setShowForm(false)}><X size={16} aria-hidden="true" /></button>
          </div>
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
            <button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button>
            <button type="button" className="primary-button" disabled={saving} onClick={() => void submit()}>{saving ? "Saving…" : "Save record"}</button>
          </div>
        </section>
      ) : null}

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>{formatCount(total)} total</h2>
          <div className="toolbar-actions">
            <label className="search-box" aria-label="Search records"><Search size={16} aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void loadRows(); }} placeholder="Search records…" /></label>
            <button type="button" className="icon-button" onClick={() => void loadRows()} aria-label="Refresh"><RefreshCw size={16} aria-hidden="true" /></button>
          </div>
        </div>
        {loading ? <div className="loading-state">Loading records…</div> : rows.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr>{config.columns.map((column) => <th key={column.key}>{column.label}</th>)}{showActionsColumn ? <th><span className="sr-only">Actions</span></th> : null}</tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={String(row._id)}>
                    {config.columns.map((column) => <td key={column.key}>{formatCell(row, column)}</td>)}
                    {showActionsColumn ? <td className="row-actions">
                      {!config.readOnly && canEdit ? <button type="button" className="row-action muted" onClick={() => openEdit(row)}><Pencil size={13} aria-hidden="true" /> Edit</button> : null}
                      {config.actions?.filter((action) => allowedActions.includes(action.label)).map((action) => (
                        <button type="button" key={action.path} className={`row-action ${action.tone ?? "muted"}`} onClick={() => void runAction(action.path, String(row._id), action.label)}>{action.label}<ChevronRight size={13} aria-hidden="true" /></button>
                      ))}
                      {canEdit && row.isActive === false ? <button type="button" className="row-action" onClick={() => void setActive(String(row._id), true)}><RotateCcw size={13} aria-hidden="true" /> Enable</button> : null}
                      {deletable.has(resource) && canDelete && row.isActive !== false ? <button type="button" className="row-action danger icon-only" onClick={() => void remove(String(row._id))} aria-label="Disable record"><Trash2 size={14} aria-hidden="true" /></button> : null}
                    </td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true"><Plus size={20} /></span>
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
  const inputId = `field-${field.key.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

  if (field.type === "lines") {
    return <div className="field wide"><label>{field.label}</label><LineItemsEditor mode={field.lineMode ?? "inventory"} value={(value as LineDraft[]) ?? []} options={options ?? []} onChange={onChange} />{field.helper ? <small>{field.helper}</small> : null}</div>;
  }

  if (field.type === "packSize") {
    const pack = (value as { value?: string; unit?: string }) ?? {};
    return (
      <div className="field">
        <label htmlFor={inputId}>{field.label}</label>
        <div className="inline-fields">
          <input id={inputId} className="text-control" type="number" min="0" inputMode="decimal" value={pack.value ?? ""} onChange={(event) => onChange({ value: event.target.value, unit: pack.unit ?? "g" })} placeholder="Value…" />
          <select aria-label={`${field.label} unit`} className="select-control" value={pack.unit ?? "g"} onChange={(event) => onChange({ value: pack.value ?? "", unit: event.target.value })}>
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
        <label htmlFor={inputId}>{field.label}</label>
        <select id={inputId} className="select-control" value={value ? "true" : "false"} onChange={(event) => onChange(event.target.value === "true")}>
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
        <label htmlFor={inputId}>{field.label}</label>
        <select id={inputId} className="select-control" value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} required={field.required}>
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
        <label htmlFor={inputId}>{field.label}</label>
        <textarea id={inputId} className="text-control" rows={3} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} placeholder={field.type === "json" ? "JSON…" : `${field.label}…`} />
        {field.helper ? <small>{field.helper}</small> : null}
      </div>
    );
  }

  return (
    <div className={className}>
      <label htmlFor={inputId}>{field.label}</label>
      <input
        id={inputId}
        className="text-control"
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "password" ? "password" : "text"}
        inputMode={field.type === "number" ? "decimal" : undefined}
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

  const updateItem = (index: number, itemId: string) => {
    const option = relevantOptions.find((entry) => String(entry._id) === itemId);
    const nextUnits = unitsForLine(option, mode);
    const rows = [...value];
    rows[index] = { ...rows[index], itemId, unit: nextUnits.includes(rows[index].unit ?? "") ? rows[index].unit : nextUnits[0] };
    onChange(rows);
  };

  const removeRow = (index: number) => {
    onChange(value.filter((_, rowIndex) => rowIndex !== index));
  };

  return (
    <div className="line-editor">
      <div className={`line-header${mode === "purchase" ? " purchase-line" : ""}`}><span>{mode === "order" ? "Product" : "Item"}</span><span>Qty</span><span>Unit</span><span>{mode === "inventory" || mode === "order" || mode === "purchase" ? "Rate ₹" : " "}</span>{mode === "purchase" ? <><span>Batch no.</span><span>Expiry</span></> : null}<span /></div>
      {value.map((line, index) => (
        <div className={`line-row${mode === "purchase" ? " purchase-line" : ""}`} key={`${index}-${line.itemId}`}>
          <select aria-label={mode === "order" ? "Product" : "Item"} className="select-control" value={line.itemId ?? ""} onChange={(event) => updateItem(index, event.target.value)}>
            <option value="">Select…</option>
            {relevantOptions.map((doc) => <option key={String(doc._id)} value={String(doc._id)}>{optionLabel(doc, "name")}</option>)}
          </select>
          <input aria-label="Quantity" className="text-control" type="number" min="0" step="any" inputMode="decimal" value={line.qty ?? ""} onChange={(event) => update(index, "qty", event.target.value)} placeholder="0" />
          <select aria-label="Unit" className="select-control" value={line.unit ?? defaultUnit} onChange={(event) => update(index, "unit", event.target.value)}>
            {unitsForLine(relevantOptions.find((option) => String(option._id) === line.itemId), mode).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </select>
          {mode === "inventory" || mode === "order" || mode === "purchase" ? (
            <input aria-label="Rate" className="text-control" type="number" min="0" step="0.01" inputMode="decimal" value={line.rate ?? ""} onChange={(event) => update(index, "rate", event.target.value)} placeholder="0" />
          ) : <span />}
          {mode === "purchase" ? (
            <>
              <input aria-label="Batch number" className="text-control" value={line.batchNumber ?? ""} onChange={(event) => update(index, "batchNumber", event.target.value)} placeholder="Batch…" />
              <input aria-label="Expiry date" className="text-control" type="date" value={line.expiryDate ?? ""} onChange={(event) => update(index, "expiryDate", event.target.value)} />
            </>
          ) : null}
          <button type="button" className="icon-button" onClick={() => removeRow(index)} aria-label="Remove line"><X size={14} aria-hidden="true" /></button>
        </div>
      ))}
      <button type="button" className="add-line" onClick={add}><Plus size={15} aria-hidden="true" /> Add line</button>
      <small>Options load from {itemResource} in the database.</small>
    </div>
  );
}
