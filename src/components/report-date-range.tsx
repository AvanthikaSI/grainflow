"use client";

import { Filter } from "lucide-react";

export function ReportDateRange({
  from,
  to,
  loading,
  onFromChange,
  onToChange,
  onApply,
  onClear,
}: {
  from: string;
  to: string;
  loading: boolean;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  onApply: () => void;
  onClear: () => void;
}) {
  return (
    <section className="panel form-panel report-filter-panel">
      <div className="panel-header">
        <div><p className="eyebrow">REPORT FILTER</p><h2>Date range</h2></div>
        <span className="soft-pill"><Filter size={13} /> Shared across every report</span>
      </div>
      <div className="form-grid report-date-grid">
        <div className="field">
          <label>From date</label>
          <input className="text-control" type="date" value={from} onChange={(event) => onFromChange(event.target.value)} />
        </div>
        <div className="field">
          <label>To date</label>
          <input className="text-control" type="date" value={to} onChange={(event) => onToChange(event.target.value)} />
        </div>
        <div className="report-filter-actions">
          <button className="secondary-button" onClick={onClear}>Clear</button>
          <button className="primary-button" onClick={onApply} disabled={loading}>{loading ? "Loading…" : "Apply filters"}</button>
        </div>
      </div>
    </section>
  );
}
