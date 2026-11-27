"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronRight, Coins, Factory, Languages, Plus, RefreshCw, RotateCcw, Scale, Trash2, X } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatCount, formatPaisa, paisaFromRupees } from "@/src/lib/money";
import { productionCopy, type ProductionCopy, type ProductionLanguage } from "@/src/lib/production-i18n";
import { convertToBaseUnit, getConversionFactor, unitOptions, type Unit, type UnitDefinition } from "@/src/lib/units";
import { formatDate, StatusPill } from "@/src/components/ui";
import { useConfirm } from "@/src/components/confirm-dialog";

type DocRef = string | { _id?: string; name?: string; baseUnit?: string; unitsPerCarton?: number; sellingPricePaisa?: number } | null;
type OverheadType = "labour" | "power" | "gas" | "other";
type OverheadDoc = { _id: string; type: OverheadType; amountPaisa: number; period?: string };

type ProductOption = { _id: string; name: string; baseUnit?: string; cartonSize?: number };

type SnapshotLine = {
  itemId: DocRef;
  itemName?: string;
  itemKind?: string;
  baseUnit?: string;
  qtyPerBatch?: number;
  unit?: string;
  qtyBase?: number;
};

type IssuedLine = {
  itemId: DocRef;
  itemName?: string;
  itemKind?: string;
  qty: number;
  unit: string;
  qtyBase: number;
  plannedQtyBase?: number;
  ratePaisaPerBaseUnit?: number;
  costPaisa?: number;
  variancePct?: number;
  flagged?: boolean;
  flagReason?: string;
};

type RunDoc = {
  _id: string;
  productId: DocRef;
  runDate: string;
  plannedOutputQty: number;
  actualOutputQty: number;
  outputBatchNumber?: string;
  outputExpiryDate?: string;
  yieldVariancePct?: number;
  varianceFlags?: string[];
  status: "draft" | "posted" | "cancelled";
  materialCostPaisa?: number;
  overheadPaisa?: number;
  costPerPacketPaisa?: number;
  wastage?: Record<string, number>;
  bomSnapshot?: { version?: number; batchExpectedOutputQty?: number; tolerancePct?: number; lines?: SnapshotLine[] };
  issuedLines: IssuedLine[];
  reversalId?: string;
};

type LedgerRow = {
  _id: string;
  itemId: string;
  itemKind: string;
  direction: "in" | "out";
  qtyBase: number;
  ratePaisaPerBaseUnit?: number;
  sourceType: string;
  createdAt: string;
};

type PlanLine = {
  itemId: string;
  itemName: string;
  itemKind: string;
  baseUnit: string;
  cartonSize: number | null;
  qtyPerBatch: number;
  unit: string;
  qtyBase: number;
};

type PlanResponse = {
  product: { _id: string; name: string; baseUnit?: string; cartonSize?: number };
  bom: {
    _id: string;
    version: number;
    batchExpectedOutputQty: number;
    tolerancePct: number;
    effectiveFrom: string;
    lines: PlanLine[];
  };
};

type IssueDraft = {
  itemId: string;
  itemName: string;
  plannedQty: number;
  plannedUnit: string;
  plannedBaseQty: number;
  baseUnit: string;
  cartonSize: number | null;
  qty: string;
  unit: string;
};

type WastageRow = { id: string; label: string; qty: string };
type OverheadRow = { id: string; type: OverheadType; amount: string };
type DetailResponse = { run: RunDoc; ledger: LedgerRow[]; reversal: { _id: string; reason?: string } | null; overheads: OverheadDoc[] };

function refId(value: DocRef) {
  if (typeof value === "string") return value;
  return value?._id ? String(value._id) : "";
}

function refName(value: DocRef, fallback = "Item") {
  if (typeof value === "string") return fallback;
  return value?.name ?? fallback;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function wastageRow(): WastageRow {
  return { id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, label: "", qty: "" };
}

function overheadRow(): OverheadRow {
  return { id: `o-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, type: "labour", amount: "" };
}

const overheadTypeOptions: OverheadType[] = ["labour", "power", "gas", "other"];

function varianceText(value: number | undefined | null) {
  if (value === undefined || value === null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 100) / 100;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

function unitDefinition(baseUnit: string, cartonSize: number | null): UnitDefinition | null {
  if (!["g", "ml", "piece", "packet"].includes(baseUnit)) return null;
  return { baseUnit: baseUnit as UnitDefinition["baseUnit"], cartonSize: cartonSize ?? undefined };
}

function compatibleUnits(baseUnit: string, cartonSize: number | null) {
  const definition = unitDefinition(baseUnit, cartonSize);
  if (!definition) return [];
  return unitOptions.filter((unit) => {
    try {
      getConversionFactor(unit, definition);
      return true;
    } catch {
      return false;
    }
  });
}

function toBaseQty(qtyText: string, unit: string, baseUnit: string, cartonSize: number | null) {
  const definition = unitDefinition(baseUnit, cartonSize);
  const qty = Number(qtyText);
  if (!definition || !qtyText || !Number.isFinite(qty) || qty <= 0) return null;
  try {
    return convertToBaseUnit(qty, unit as Unit, definition);
  } catch {
    return null;
  }
}

function buildWastage(rows: WastageRow[]) {
  const wastage: Record<string, number> = {};
  for (const row of rows) {
    const label = row.label.trim();
    const rawQty = row.qty.trim();
    if (!label && !rawQty) continue;
    if (!label || !rawQty) throw new Error("Each wastage entry needs both a label and a quantity");
    const qty = Number(rawQty);
    if (!Number.isFinite(qty) || qty < 0) throw new Error(`Invalid wastage quantity for ${label}`);
    if (label in wastage) throw new Error(`Wastage label must be unique: ${label}`);
    wastage[label] = qty;
  }
  return wastage;
}

function buildOverheads(rows: OverheadRow[]) {
  const result: Array<{ type: OverheadType; amountPaisa: number }> = [];
  for (const row of rows) {
    const rawAmount = row.amount.trim();
    if (!rawAmount) continue;
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Enter a positive rupee amount for ${row.type} overhead`);
    result.push({ type: row.type, amountPaisa: paisaFromRupees(amount) });
  }
  return result;
}

export function ProductionWorkspace({ canCreate, canReverse, focusId }: {
  canCreate: boolean;
  canReverse: boolean;
  focusId?: string;
}) {
  const confirm = useConfirm();
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [runs, setRuns] = useState<RunDoc[]>([]);
  const [attention, setAttention] = useState<RunDoc[]>([]);
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [issues, setIssues] = useState<IssueDraft[]>([]);
  const [wastage, setWastage] = useState<WastageRow[]>([wastageRow()]);
  const [overheads, setOverheads] = useState<OverheadRow[]>([overheadRow()]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [actualOutput, setActualOutput] = useState("");
  const [outputBatchNumber, setOutputBatchNumber] = useState("");
  const [outputExpiryDate, setOutputExpiryDate] = useState("");
  const [runDate, setRunDate] = useState(today());
  const [selectedRunId, setSelectedRunId] = useState<string | null>(focusId ?? null);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [planLoading, setPlanLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [language, setLanguage] = useState<ProductionLanguage>("en");
  const copy = productionCopy[language];

  const loadRuns = useCallback(async () => {
    try {
      const [all, flagged] = await Promise.all([
        apiFetch<{ data: RunDoc[] }>("/api/production-runs?limit=100&sort=runDate:desc"),
        apiFetch<{ data: RunDoc[] }>("/api/production-runs?flagged=true&limit=5&sort=runDate:desc"),
      ]);
      setRuns(all.data);
      setAttention(flagged.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load production runs");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      const result = await apiFetch<{ data: ProductOption[] }>("/api/products?active=true&limit=200&sort=name:asc");
      setProducts(result.data);
    } catch (caught) {
      setError((current) => current || (caught instanceof Error ? caught.message : "Unable to load products"));
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setSelectedRunId(id);
    setDetailLoading(true);
    setError("");
    try {
      setDetail(await apiFetch<DetailResponse>(`/api/production-runs/${id}/detail`));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load production run");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRuns();
    void loadProducts();
  }, [loadProducts, loadRuns]);

  useEffect(() => {
    if (focusId) void loadDetail(focusId);
  }, [focusId, loadDetail]);

  useEffect(() => {
    const stored = window.localStorage.getItem("grainflow-production-language");
    if (stored === "ta" || stored === "en") setLanguage(stored);
  }, []);

  const toggleLanguage = () => {
    const next: ProductionLanguage = language === "en" ? "ta" : "en";
    setLanguage(next);
    window.localStorage.setItem("grainflow-production-language", next);
  };

  const loadPlan = async (productId: string) => {
    setSelectedProductId(productId);
    setPlan(null);
    setIssues([]);
    setActualOutput("");
    setWastage([wastageRow()]);
    setOverheads([overheadRow()]);
    setError("");
    if (!productId) return;

    setPlanLoading(true);
    try {
      const result = await apiFetch<PlanResponse>(`/api/production-runs/plan?productId=${encodeURIComponent(productId)}`);
      setPlan(result);
      setIssues(result.bom.lines.map((line) => ({
        itemId: line.itemId,
        itemName: line.itemName,
        plannedQty: line.qtyPerBatch,
        plannedUnit: line.unit,
        plannedBaseQty: line.qtyBase,
        baseUnit: line.baseUnit,
        cartonSize: line.cartonSize,
        qty: String(line.qtyPerBatch),
        unit: line.unit,
      })));
      setActualOutput(String(result.bom.batchExpectedOutputQty));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load the active BOM");
    } finally {
      setPlanLoading(false);
    }
  };

  const openForm = () => {
    setShowForm((current) => !current);
    setError("");
  };

  const submit = async () => {
    if (!plan || !selectedProductId) {
      setError("Select a product with an active BOM before posting the run");
      return;
    }
    const parsedOutput = Number(actualOutput);
    if (!Number.isInteger(parsedOutput) || parsedOutput <= 0) {
      setError(copy.actualOutputError);
      return;
    }

    try {
      const issuedLines = issues.map((line) => {
        const qty = Number(line.qty);
        if (!Number.isFinite(qty) || qty <= 0) throw new Error(`${copy.issuedQtyError} ${line.itemName}`);
        if (toBaseQty(line.qty, line.unit, line.baseUnit, line.cartonSize) === null) {
          throw new Error(`The quantity and unit for ${line.itemName} cannot be converted to ${line.baseUnit}`);
        }
        return { itemId: line.itemId, qty, unit: line.unit };
      });
      const wastageMap = buildWastage(wastage);
      const overheadLines = buildOverheads(overheads);

      setSaving(true);
      setError("");
      const created = await apiFetch<RunDoc>("/api/production-runs", {
        method: "POST",
        body: JSON.stringify({
          productId: selectedProductId,
          runDate: new Date(`${runDate}T00:00:00`).toISOString(),
          issuedLines,
          actualOutputQty: parsedOutput,
          outputBatchNumber: outputBatchNumber.trim() || undefined,
          outputExpiryDate: outputExpiryDate ? new Date(`${outputExpiryDate}T00:00:00.000Z`).toISOString() : undefined,
          wastage: wastageMap,
          overheads: overheadLines,
        }),
      });
      setMessage(copy.postSuccess);
      setOutputBatchNumber("");
      setOutputExpiryDate("");
      setShowForm(false);
      setPlan(null);
      setSelectedProductId("");
      setIssues([]);
      setWastage([wastageRow()]);
      setOverheads([overheadRow()]);
      setActualOutput("");
      await loadRuns();
      await loadDetail(created._id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to post production run");
    } finally {
      setSaving(false);
    }
  };

  const reverse = async () => {
    if (!selectedRunId) return;
    if (!(await confirm({
      title: copy.reverseConfirm,
      description: "Offsetting stock movements will be posted and the run will be marked cancelled.",
      confirmLabel: "Reverse run",
      tone: "danger",
    }))) return;
    setReversing(true);
    setError("");
    try {
      await apiFetch(`/api/production-runs/${selectedRunId}/reverse`, { method: "POST", body: "{}" });
      setMessage(copy.reverseSuccess);
      await loadRuns();
      await loadDetail(selectedRunId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to reverse production run");
    } finally {
      setReversing(false);
    }
  };

  const startCorrection = (run: RunDoc) => {
    setShowForm(true);
    setDetail(null);
    setSelectedRunId(null);
    void loadPlan(refId(run.productId));
  };

  const submittedOutput = Number(actualOutput);
  const yieldPreview = plan && Number.isFinite(submittedOutput) && submittedOutput > 0
    ? ((submittedOutput - plan.bom.batchExpectedOutputQty) / plan.bom.batchExpectedOutputQty) * 100
    : null;
  const overheadPreviewPaisa = overheads.reduce((total, row) => {
    const amount = Number(row.amount);
    return Number.isFinite(amount) && amount > 0 ? total + paisaFromRupees(amount) : total;
  }, 0);

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <h1>{copy.heading}</h1>
          <p className="subtitle">{copy.subtitle}</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={toggleLanguage}><Languages size={16} aria-hidden="true" /> {language === "en" ? "தமிழ்" : "English"}</button>
          <Link href="/costing" className="secondary-button"><Scale size={16} aria-hidden="true" /> {copy.costing}</Link>
          <button type="button" className="secondary-button" onClick={() => void loadRuns()}><RefreshCw size={16} aria-hidden="true" /> {copy.refresh}</button>
          {canCreate ? <button type="button" className="primary-button" onClick={openForm}><Plus size={17} aria-hidden="true" /> {showForm ? copy.closeForm : copy.newRun}</button> : null}
        </div>
      </div>

      {error ? <div className="inline-error" role="alert">{error}</div> : null}
      {message ? <div className="inline-success" role="status" aria-live="polite"><Check size={15} aria-hidden="true" /> {message}<button type="button" aria-label="Dismiss message" onClick={() => setMessage("")}><X size={14} aria-hidden="true" /></button></div> : null}
      {focusId ? <div className="inline-success" role="status" aria-live="polite"><Check size={15} aria-hidden="true" /> {copy.showingRun} <span className="mono">{focusId.slice(-8)}</span><Link href="/records/production-runs">{copy.showAll}</Link></div> : null}

      {attention.length ? (
        <section className="panel table-panel attention-panel">
          <div className="table-toolbar">
            <h2>{copy.flaggedRuns}</h2>
            <span className="soft-pill"><AlertTriangle size={13} aria-hidden="true" /> {attention.length} {copy.flagged}</span>
          </div>
          <div className="attention-list">
            {attention.map((run) => (
              <button type="button" className="attention-item" key={run._id} onClick={() => void loadDetail(run._id)}>
                <span className="attention-icon" aria-hidden="true"><AlertTriangle size={15} /></span>
                <span className="attention-copy">
                  <strong>{refName(run.productId, "Product")}</strong>
                  <small>{formatDate(run.runDate)} · {copy.yield} {varianceText(run.yieldVariancePct)} · {run.varianceFlags?.length ?? 0} {copy.flags}</small>
                </span>
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {showForm && canCreate ? (
        <section className="panel form-panel">
          <div className="panel-header">
            <h2>{copy.issuePost}</h2>
            <button type="button" className="icon-button" aria-label="Close production form" onClick={openForm}><X size={16} aria-hidden="true" /></button>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="prod-product">{copy.product}</label>
              <select id="prod-product" className="select-control" value={selectedProductId} onChange={(event) => void loadPlan(event.target.value)}>
                <option value="">{copy.selectProduct}</option>
                {products.map((product) => <option key={product._id} value={product._id}>{product.name}</option>)}
              </select>
              <small>{copy.latestBomHelp}</small>
            </div>
            <div className="field">
              <label htmlFor="prod-run-date">{copy.runDate}</label>
              <input id="prod-run-date" className="text-control" type="date" value={runDate} onChange={(event) => setRunDate(event.target.value)} />
            </div>
          </div>

          {planLoading ? <div className="loading-state">{copy.loadingBom}</div> : null}
          {!planLoading && !plan && selectedProductId ? <div className="empty-state"><span className="empty-icon" aria-hidden="true"><Factory size={20} /></span><div><strong>{copy.noBomTitle}</strong><p>{copy.noBomHelp}</p></div></div> : null}

          {plan ? (
            <>
              <div className="planned-banner">
                <div><span className="planned-label">{copy.plannedReadOnly}</span><strong>{plan.product.name}</strong><small>BOM v{plan.bom.version} · {formatDate(plan.bom.effectiveFrom)}</small></div>
                <div className="planned-stat"><span className="planned-label">{copy.batchOutput}</span><strong>{formatCount(plan.bom.batchExpectedOutputQty)} {plan.product.baseUnit ?? "packet"}</strong></div>
                <div className="planned-stat"><span className="planned-label">{copy.tolerance}</span><strong>{plan.bom.tolerancePct}%</strong></div>
              </div>

              <div className="table-wrap production-issue-wrap">
                <table className="production-issue-table">
                  <thead><tr><th>{copy.component}</th><th>{copy.planned}</th><th>{copy.actualIssued}</th><th>{copy.unit}</th><th>{copy.baseQty}</th><th>{copy.variance}</th></tr></thead>
                  <tbody>
                    {issues.map((line, index) => {
                      const actualBase = toBaseQty(line.qty, line.unit, line.baseUnit, line.cartonSize);
                      const variance = actualBase !== null && line.plannedBaseQty > 0
                        ? ((actualBase - line.plannedBaseQty) / line.plannedBaseQty) * 100
                        : null;
                      const flagged = variance !== null && Math.abs(variance) > plan.bom.tolerancePct;
                      return (
                        <tr key={line.itemId} className={flagged ? "flagged-row" : ""}>
                          <td><strong>{line.itemName}</strong><small>{line.baseUnit} {copy.baseUnit}</small></td>
                          <td className="planned-value">{formatCount(line.plannedQty)} {line.plannedUnit}<small>{formatCount(line.plannedBaseQty)} {line.baseUnit}</small></td>
                          <td><input aria-label={`${line.itemName} ${copy.actualIssued}`} className="text-control" type="number" min="0" step="any" inputMode="decimal" value={line.qty} onChange={(event) => setIssues((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, qty: event.target.value } : row))} /></td>
                          <td>
                            <select aria-label={`${line.itemName} ${copy.unit}`} className="select-control" value={line.unit} onChange={(event) => setIssues((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, unit: event.target.value } : row))}>
                              {compatibleUnits(line.baseUnit, line.cartonSize).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                            </select>
                          </td>
                          <td>{actualBase !== null ? `${formatCount(actualBase)} ${line.baseUnit}` : "—"}</td>
                          <td><span className={`variance-badge ${flagged ? "flagged" : "within"}`}>{varianceText(variance)}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="production-output-grid">
                <div className="production-output-card">
                  <div className="field">
                    <label htmlFor="prod-actual-output">{copy.actualOutput} ({plan.product.baseUnit ?? "packet"})</label>
                    <input id="prod-actual-output" className="text-control" type="number" min="1" step="1" inputMode="numeric" value={actualOutput} onChange={(event) => setActualOutput(event.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="prod-output-batch">{copy.outputBatch}</label>
                    <input id="prod-output-batch" className="text-control" spellCheck={false} value={outputBatchNumber} onChange={(event) => setOutputBatchNumber(event.target.value)} placeholder={copy.batchPlaceholder} />
                  </div>
                  <div className="field">
                    <label htmlFor="prod-expiry-date">{copy.bestBefore}</label>
                    <input id="prod-expiry-date" className="text-control" type="date" value={outputExpiryDate} onChange={(event) => setOutputExpiryDate(event.target.value)} />
                  </div>
                  <div className="yield-preview">
                    <span className={`variance-badge ${yieldPreview !== null && Math.abs(yieldPreview) > plan.bom.tolerancePct ? "flagged" : "within"}`}>{varianceText(yieldPreview)}</span>
                    <span>{copy.yieldVsPlanned} {formatCount(plan.bom.batchExpectedOutputQty)}</span>
                  </div>
                </div>

                <div className="production-output-card">
                  <div className="wastage-heading"><div><strong>{copy.wastageNotes}</strong><small>{copy.wastage}</small></div><button type="button" className="add-line" onClick={() => setWastage((current) => [...current, wastageRow()])}><Plus size={14} aria-hidden="true" /> {copy.addWastage}</button></div>
                  {wastage.map((row, index) => (
                    <div className="wastage-row" key={row.id}>
                      <input aria-label={copy.wastagePlaceholder} className="text-control" value={row.label} placeholder={copy.wastagePlaceholder} onChange={(event) => setWastage((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, label: event.target.value } : item))} />
                      <input aria-label={copy.qty} className="text-control" type="number" min="0" step="any" inputMode="decimal" value={row.qty} placeholder={copy.qty} onChange={(event) => setWastage((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, qty: event.target.value } : item))} />
                      <button type="button" className="icon-button" onClick={() => setWastage((current) => current.length === 1 ? [wastageRow()] : current.filter((_, rowIndex) => rowIndex !== index))} aria-label={copy.removeWastageRow}><Trash2 size={14} aria-hidden="true" /></button>
                    </div>
                  ))}
                  <small>{copy.wastageLabelsHelp}</small>
                </div>

                <div className="production-output-card production-overhead-card">
                  <div className="wastage-heading">
                    <div><strong>{copy.overheadsAllocated}</strong><small>{copy.directOverheads}</small></div>
                    <div className="cost-heading-actions">
                      <span className="soft-pill"><Coins size={13} aria-hidden="true" /> {formatPaisa(overheadPreviewPaisa)}</span>
                      <button type="button" className="add-line" onClick={() => setOverheads((current) => [...current, overheadRow()])}><Plus size={14} aria-hidden="true" /> {copy.add}</button>
                    </div>
                  </div>
                  {overheads.map((row, index) => (
                    <div className="overhead-row" key={row.id}>
                      <select aria-label={copy.directOverheads} className="select-control" value={row.type} onChange={(event) => setOverheads((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, type: event.target.value as OverheadType } : item))}>
                        {overheadTypeOptions.map((option) => <option key={option} value={option}>{copy[option]}</option>)}
                      </select>
                      <input aria-label={copy.amountPlaceholder} className="text-control" type="number" min="0" step="0.01" inputMode="decimal" value={row.amount} placeholder={copy.amountPlaceholder} onChange={(event) => setOverheads((current) => current.map((item, rowIndex) => rowIndex === index ? { ...item, amount: event.target.value } : item))} />
                      <button type="button" className="icon-button" onClick={() => setOverheads((current) => current.length === 1 ? [overheadRow()] : current.filter((_, rowIndex) => rowIndex !== index))} aria-label={copy.removeOverheadRow}><Trash2 size={14} aria-hidden="true" /></button>
                    </div>
                  ))}
                  <small>{copy.costFormula}</small>
                </div>
              </div>

              <div className="form-actions">
                <button type="button" className="secondary-button" onClick={() => setShowForm(false)}>{copy.cancel}</button>
                <button type="button" className="primary-button" disabled={saving} onClick={() => void submit()}>{saving ? copy.posting : copy.postRun}</button>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {selectedRunId && detailLoading ? <section className="panel"><div className="loading-state">{copy.loadingDetail}</div></section> : null}
      {detail && !detailLoading ? (
        <RunDetail
          detail={detail}
          copy={copy}
          canCreate={canCreate}
          canReverse={canReverse}
          reversing={reversing}
          onReverse={reverse}
          onCorrect={startCorrection}
        />
      ) : null}

      <section className="panel table-panel">
        <div className="table-toolbar">
          <h2>{loading ? copy.loading : `${formatCount(runs.length)} ${copy.productionRuns}`}</h2>
          <button type="button" className="icon-button" onClick={() => void loadRuns()} aria-label={copy.refreshRuns}><RefreshCw size={16} aria-hidden="true" /></button>
        </div>
        {loading ? <div className="loading-state">{copy.loadingRuns}</div> : runs.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>{copy.date}</th><th>{copy.product}</th><th>{copy.planned}</th><th>{copy.actual}</th><th>{copy.yieldVariance}</th><th>{copy.flags}</th><th>{copy.status}</th><th><span className="sr-only">{copy.openDetail}</span></th></tr></thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run._id} className={run.varianceFlags?.length ? "flagged-row" : ""}>
                    <td>{formatDate(run.runDate)}</td>
                    <td><strong>{refName(run.productId, "Product")}</strong><small className="mono">{run._id.slice(-8)}</small></td>
                    <td>{formatCount(run.plannedOutputQty)}</td>
                    <td>{formatCount(run.actualOutputQty)}</td>
                    <td><span className={`variance-badge ${run.varianceFlags?.length ? "flagged" : "within"}`}>{varianceText(run.yieldVariancePct)}</span></td>
                    <td><span className="soft-pill">{run.varianceFlags?.length ?? 0}</span></td>
                    <td><StatusPill value={run.status} /></td>
                    <td><button type="button" className="row-action" onClick={() => void loadDetail(run._id)}>{copy.openDetail} <ChevronRight size={13} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty-state"><span className="empty-icon" aria-hidden="true"><Factory size={20} /></span><div><strong>{copy.noRuns}</strong><p>{copy.noRunsHelp}</p></div></div>}
      </section>
    </main>
  );
}

function RunDetail({ detail, copy, canCreate, canReverse, reversing, onReverse, onCorrect }: {
  detail: DetailResponse;
  copy: ProductionCopy;
  canCreate: boolean;
  canReverse: boolean;
  reversing: boolean;
  onReverse: () => void;
  onCorrect: (run: RunDoc) => void;
}) {
  const { run, ledger, overheads } = detail;
  const productName = refName(run.productId, "Product");
  const productRef = typeof run.productId === "object" ? run.productId : null;
  const sellingPricePaisa = Number(productRef?.sellingPricePaisa ?? 0);
  const costPerPacketPaisa = Number(run.costPerPacketPaisa ?? 0);
  const marginPaisa = sellingPricePaisa - costPerPacketPaisa;
  const marginPct = sellingPricePaisa > 0 ? Math.round((marginPaisa / sellingPricePaisa) * 10000) / 100 : 0;
  const rawMaterialCostPaisa = run.issuedLines.reduce((total, line) => total + (line.itemKind === "packaging" ? 0 : Number(line.costPaisa ?? 0)), 0);
  const packagingCostPaisa = run.issuedLines.reduce((total, line) => total + (line.itemKind === "packaging" ? Number(line.costPaisa ?? 0) : 0), 0);
  const overheadTotalPaisa = overheads.length ? overheads.reduce((total, row) => total + Number(row.amountPaisa ?? 0), 0) : Number(run.overheadPaisa ?? 0);
  const overheadByType = overheads.reduce((totals, row) => {
    totals[row.type] = (totals[row.type] ?? 0) + Number(row.amountPaisa ?? 0);
    return totals;
  }, { labour: 0, power: 0, gas: 0, other: 0 } as Record<OverheadType, number>);
  if (!overheads.length) overheadByType.other = overheadTotalPaisa;
  const totalRunCostPaisa = rawMaterialCostPaisa + packagingCostPaisa + overheadTotalPaisa;
  const tolerance = run.bomSnapshot?.tolerancePct ?? 3;
  const snapshotById = new Map((run.bomSnapshot?.lines ?? []).map((line) => [refId(line.itemId), line]));
  const itemNameById = new Map(run.issuedLines.map((line) => [refId(line.itemId), line.itemName ?? refName(line.itemId)]));
  const productId = refId(run.productId);
  if (productName) itemNameById.set(productId, productName);
  const yieldFlagged = Math.abs(run.yieldVariancePct ?? 0) > tolerance;

  return (
    <section className="panel table-panel production-detail">
      <div className="panel-header">
        <div>
          <h2>{productName} <StatusPill value={run.status} /></h2>
          <p className="panel-subcopy mono">{copy.detailRun} · {run._id.slice(-8)}</p>
        </div>
        <div className="heading-actions">
          {canReverse && run.status === "posted" ? <button type="button" className="secondary-button danger-text" disabled={reversing} onClick={onReverse}><RotateCcw size={15} aria-hidden="true" /> {reversing ? copy.reversing : copy.reverseRun}</button> : null}
          {canCreate && run.status === "cancelled" ? <button type="button" className="secondary-button" onClick={() => onCorrect(run)}><Plus size={15} aria-hidden="true" /> {copy.correctedRun}</button> : null}
        </div>
      </div>

      <div className="production-summary-grid">
        <div className="summary-tile"><span className="summary-tile-label">{copy.plannedOutput}</span><strong>{formatCount(run.plannedOutputQty)}</strong><small>BOM v{run.bomSnapshot?.version ?? "—"} · {copy.tolerance} {tolerance}%</small></div>
        <div className="summary-tile"><span className="summary-tile-label">{copy.actualOutputLabel}</span><strong>{formatCount(run.actualOutputQty)}</strong><small>{run.outputBatchNumber ? `${run.outputBatchNumber}${run.outputExpiryDate ? ` · ${copy.batchExpires} ${formatDate(run.outputExpiryDate)}` : ""}` : copy.postedToStock}</small></div>
        <div className="summary-tile"><span className="summary-tile-label">{copy.yieldVariance}</span><strong><span className={`variance-badge ${yieldFlagged ? "flagged" : "within"}`}>{varianceText(run.yieldVariancePct)}</span></strong><small>{yieldFlagged ? copy.outsideTolerance : copy.withinTolerance}</small></div>
        <div className="summary-tile"><span className="summary-tile-label">{copy.costPerPacket}</span><strong>{formatPaisa(costPerPacketPaisa)}</strong><small>{copy.costPerPacketHelp} {formatCount(run.actualOutputQty)}<span className="cost-inline-margin">{sellingPricePaisa > 0 ? `${formatPaisa(marginPaisa)} · ${marginPct}%` : copy.setSellingPrice}</span></small></div>
      </div>

      <div className="cost-breakdown">
        <div className="cost-breakdown-head">
          <h3>{copy.costMargin}</h3>
          <span className="soft-pill"><Scale size={13} aria-hidden="true" /> {copy.wacOverheads}</span>
        </div>
        <div className="cost-breakdown-grid">
          <div><span>{copy.rawMaterials}</span><strong>{formatPaisa(rawMaterialCostPaisa)}</strong></div>
          <div><span>{copy.packaging}</span><strong>{formatPaisa(packagingCostPaisa)}</strong></div>
          <div><span>{copy.directOverheadsCost}</span><strong>{formatPaisa(overheadTotalPaisa)}</strong></div>
          <div><span>{copy.totalRunCost}</span><strong>{formatPaisa(totalRunCostPaisa)}</strong></div>
          <div><span>{copy.actualOutput}</span><strong>{formatCount(run.actualOutputQty)}</strong></div>
          <div><span>{copy.costPerPacketLabel}</span><strong>{formatPaisa(costPerPacketPaisa)}</strong></div>
          <div><span>{copy.sellingPrice}</span><strong>{formatPaisa(sellingPricePaisa)}</strong></div>
          <div className={marginPaisa < 0 ? "negative" : "positive"}><span>{copy.marginPerPacket}</span><strong>{formatPaisa(marginPaisa)} <small>{marginPct}%</small></strong></div>
        </div>
        <div className="overhead-breakdown-list">
          {overheadTypeOptions.map((option) => <span key={option}><i />{copy[option]} <strong>{formatPaisa(overheadByType[option])}</strong></span>)}
        </div>
        <p className="cost-method">{copy.costMethod}</p>
      </div>

      <div className="table-toolbar production-subsection">
        <h2>{copy.componentConsumption}</h2>
        {run.varianceFlags?.length ? <span className="soft-pill warn-pill"><AlertTriangle size={13} aria-hidden="true" /> {run.varianceFlags.length} {copy.flags}</span> : <span className="soft-pill"><Check size={13} aria-hidden="true" /> {copy.withinTolerance}</span>}
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>{copy.component}</th><th>{copy.planned}</th><th>{copy.actualIssued}</th><th>{copy.baseQty}</th><th>{copy.variance}</th><th>{copy.flag}</th></tr></thead>
          <tbody>
            {run.issuedLines.map((line) => {
              const itemId = refId(line.itemId);
              const planned = snapshotById.get(itemId);
              const itemRef = typeof line.itemId === "object" ? line.itemId : null;
              const baseUnit = planned?.baseUnit ?? itemRef?.baseUnit ?? "";
              return (
                <tr key={itemId} className={line.flagged ? "flagged-row" : ""}>
                  <td><strong>{line.itemName ?? refName(line.itemId)}</strong><small>{line.itemKind?.replaceAll("_", " ") ?? copy.lineComponent}</small></td>
                  <td>{planned ? `${formatCount(planned.qtyPerBatch ?? 0)} ${planned.unit ?? ""}` : `${formatCount(line.plannedQtyBase ?? 0)} ${copy.baseUnit}`}<small>{formatCount(line.plannedQtyBase ?? planned?.qtyBase ?? 0)} {baseUnit}</small></td>
                  <td>{formatCount(line.qty)} {line.unit}<small>{formatCount(line.qtyBase)} {baseUnit}</small></td>
                  <td>{formatCount(line.qtyBase)} {baseUnit}</td>
                  <td><span className={`variance-badge ${line.flagged ? "flagged" : "within"}`}>{varianceText(line.variancePct)}</span></td>
                  <td>{line.flagReason ? <span className="flag-reason">{line.flagReason}</span> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="production-detail-grid">
        <div>
          <div className="table-toolbar production-subsection"><h2>{copy.runNotes}</h2></div>
          {Object.entries(run.wastage ?? {}).length ? (
            <div className="wastage-list">
              {Object.entries(run.wastage ?? {}).map(([label, qty]) => <div key={label}><span>{label}</span><strong>{formatCount(Number(qty))}</strong></div>)}
            </div>
          ) : <p className="muted small-copy">{copy.noWastage}</p>}
          {run.varianceFlags?.length ? <ul className="flag-list">{run.varianceFlags.map((flag) => <li key={flag}>{flag}</li>)}</ul> : null}
        </div>
        <div>
          <div className="table-toolbar production-subsection"><h2>{copy.stockEntries}</h2><Scale size={17} className="muted" aria-hidden="true" /></div>
          {ledger.length ? (
            <div className="ledger-trace-list">
              {ledger.map((row) => (
                <div className="ledger-trace-item" key={row._id}>
                  <span className={`direction ${row.direction}`}>{row.direction}</span>
                  <div><strong>{itemNameById.get(row.itemId) ?? row.itemId.slice(-8)}</strong><small>{row.sourceType.replaceAll("_", " ")} · {formatCount(row.qtyBase)} {copy.baseUnits}</small></div>
                  <Link className="source-link mono" href={`/stock?sourceId=${encodeURIComponent(run._id)}&itemId=${encodeURIComponent(row.itemId)}&entryId=${encodeURIComponent(row._id)}`}>{copy.exactEntry}</Link>
                </div>
              ))}
            </div>
          ) : <p className="muted small-copy">{copy.noLedger}</p>}
        </div>
      </div>
    </section>
  );
}
