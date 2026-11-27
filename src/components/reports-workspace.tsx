"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Download, FileSpreadsheet, FileText, RefreshCw } from "lucide-react";
import { apiFetch } from "@/src/lib/client-api";
import { formatReportCell, isReportKey, reportDefinitions, reportKeys, type ReportKey, type ReportPayload } from "@/src/lib/reports";
import { ReportDateRange } from "@/src/components/report-date-range";

function dateInput(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function currentMonth() {
  const now = new Date();
  return { from: dateInput(new Date(now.getFullYear(), now.getMonth(), 1)), to: dateInput(now) };
}

function queryFor(report: ReportKey, format: string, from: string, to: string) {
  const params = new URLSearchParams({ format });
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  return `/api/reports/${report}/export?${params.toString()}`;
}

export function ReportsWorkspace({ reportKey }: { reportKey: string }) {
  const initial = isReportKey(reportKey) ? reportKey : "sales";
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [from, setFrom] = useState(() => currentMonth().from);
  const [to, setTo] = useState(() => currentMonth().to);
  const [applied, setApplied] = useState(() => currentMonth());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadReport = useCallback(async (key: ReportKey, range: { from: string; to: string }) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      const query = params.toString();
      setReport(await apiFetch<ReportPayload>(`/api/reports/${key}${query ? `?${query}` : ""}`));
      setApplied(range);
    } catch (caught) {
      setReport(null);
      setError(caught instanceof Error ? caught.message : "Unable to load the report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const range = currentMonth();
    setFrom(range.from);
    setTo(range.to);
    setReport(null);
    void loadReport(initial, range);
  }, [initial, loadReport]);

  const apply = () => {
    if (from && to && from > to) {
      setError("The from date must not be after the to date.");
      return;
    }
    void loadReport(initial, { from, to });
  };

  const clear = () => {
    setFrom("");
    setTo("");
    void loadReport(initial, { from: "", to: "" });
  };

  const refresh = () => void loadReport(initial, applied);

  const definition = reportDefinitions[initial];
  const exportLinks = [
    { format: "csv", label: "CSV", icon: FileText },
    { format: "xlsx", label: "Excel", icon: FileSpreadsheet },
    { format: "pdf", label: "PDF", icon: FileText },
  ] as const;

  return (
    <main className="page-wrap">
      <div className="page-heading">
        <div>
          <h1>{definition.title}</h1>
          <p className="subtitle">{definition.subtitle}</p>
        </div>
        <div className="heading-actions">
          <button type="button" className="secondary-button" onClick={refresh} disabled={loading}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
          {report ? exportLinks.map((link) => (
            <a
              key={link.format}
              className="secondary-button"
              href={queryFor(initial, link.format, applied.from, applied.to)}
              download
            >
              <link.icon size={16} aria-hidden="true" /> {link.label}
            </a>
          )) : null}
          <a className="secondary-button" href={`/api/tally/export?${new URLSearchParams({ from: applied.from, to: applied.to }).toString()}`} download>
            <Download size={16} aria-hidden="true" /> Tally XML
          </a>
        </div>
      </div>

      <div className="report-tabs" role="navigation" aria-label="Reports">
        {reportKeys.map((key) => (
          <Link key={key} href={`/accountant/reports/${key}`} className={`report-tab ${initial === key ? "active" : ""}`} aria-current={initial === key ? "page" : undefined}>
            {reportDefinitions[key].label}
          </Link>
        ))}
      </div>

      {error ? <div className="inline-error" role="alert">{error}</div> : null}

      <ReportDateRange
        from={from}
        to={to}
        loading={loading}
        onFromChange={setFrom}
        onToChange={setTo}
        onApply={apply}
        onClear={clear}
      />

      {report ? (
        <>
          <div className="report-meta">
            <span className="soft-pill"><BarChart3 size={13} aria-hidden="true" /> {report.rangeLabel}</span>
            <span className="soft-pill">Generated {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(report.generatedAt))}</span>
            <span className="soft-pill"><Download size={13} aria-hidden="true" /> CSV, Excel, and PDF</span>
          </div>

          <div className="report-summary-grid">
            {report.summary.map((item) => (
              <div className="metric-card" key={item.label}>
                <p>{item.label}</p>
                <div className="metric-value">{formatReportCell(item.value, item.format ?? "text")}</div>
                {item.note ? <div className="metric-note">{item.note}</div> : null}
              </div>
            ))}
          </div>

          {report.sections.map((section) => (
            <section className="panel table-panel report-section" key={section.key}>
              <div className="table-toolbar">
                <div>
                  <h2>{section.title}</h2>
                  {section.description ? <p className="panel-copy">{section.description}</p> : null}
                </div>
                <span className="soft-pill">{section.rows.length} rows</span>
              </div>
              {section.rows.length ? (
                <div className="table-wrap">
                  <table className="report-table">
                    <thead>
                      <tr>{section.columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr>
                    </thead>
                    <tbody>
                      {section.rows.map((row, index) => (
                        <tr key={`${section.key}-${index}`}>
                          {section.columns.map((column) => (
                            <td key={column.key}>{formatReportCell(row[column.key], column.format)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                    {section.totals ? (
                      <tfoot>
                        <tr>
                          {section.columns.map((column) => (
                            <td key={column.key}>{formatReportCell(section.totals?.[column.key], column.format)}</td>
                          ))}
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
              ) : (
                <div className="empty-state">
                  <span className="empty-icon" aria-hidden="true"><BarChart3 size={20} /></span>
                  <div><strong>No rows in this range</strong><p>Change the date range or post the underlying transactions to populate this report.</p></div>
                </div>
              )}
            </section>
          ))}

          <section className="panel report-notes-panel">
            <div className="panel-header"><h2>Method and report rules</h2></div>
            <ul className="report-notes">
              {report.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          </section>
        </>
      ) : loading ? <div className="loading-state">Loading report…</div> : null}
    </main>
  );
}
