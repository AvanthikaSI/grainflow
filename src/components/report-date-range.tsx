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
        <h2>Date range</h2>
        <span className="soft-pill"><Filter size={13} aria-hidden="true" /> Shared across every report</span>
      </div>
      <div className="form-grid report-date-grid">
        <div className="field">
          <label htmlFor="report-from-date">From date</label>
          <input id="report-from-date" className="text-control" type="date" value={from} onChange={(event) => onFromChange(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="report-to-date">To date</label>
          <input id="report-to-date" className="text-control" type="date" value={to} onChange={(event) => onToChange(event.target.value)} />
        </div>
        <div className="report-filter-actions">
          <button type="button" className="secondary-button" onClick={onClear}>Clear</button>
          <button type="button" className="primary-button" onClick={onApply} disabled={loading}>{loading ? "Loading…" : "Apply filters"}</button>
        </div>
      </div>
    </section>
  );
}
