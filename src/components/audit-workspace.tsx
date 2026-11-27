"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Filter, History, RotateCcw } from "lucide-react";
import { diffAuditValues, formatAuditValue } from "@/src/lib/audit-diff";
import { apiFetch } from "@/src/lib/client-api";

type AuditUser = { _id: string; name?: string; email?: string; role?: string };

type AuditRow = {
  _id: string;
  collectionName: string;
  documentId: string;
  action: "create" | "update" | "cancel";
  before: unknown;
  after: unknown;
  at: string;
  userId?: AuditUser | string | null;
};

type AuditResponse = {
  data: AuditRow[];
  pagination: { page: number; limit: number; total: number; pages: number };
};

type AuditMeta = {
  collections: string[];
  users: AuditUser[];
};

type Filters = {
  collectionName: string;
  documentId: string;
  userId: string;
  action: string;
  from: string;
  to: string;
};

const emptyFilters: Filters = {
  collectionName: "",
  documentId: "",
  userId: "",
  action: "",
  from: "",
  to: "",
};

function isFocusedCollection(value: string) {
  const normalized = value.toLowerCase().replace(/[-_]/g, "");
  return normalized === "invoice" || normalized === "productionrun";
}

function collectionLabel(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("-", " ");
}

function auditUser(row: AuditRow) {
  if (!row.userId) return null;
  if (typeof row.userId === "string") return { _id: row.userId, name: row.userId };
  return row.userId;
}

function formatAuditDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function AuditDiffDetails({ row }: { row: AuditRow }) {
  const diff = useMemo(() => diffAuditValues(row.before, row.after), [row.before, row.after]);

  if (!diff.changes.length) {
    return <div className="audit-diff-empty">The before and after snapshots are identical after removing system fields.</div>;
  }

  return (
    <div className="audit-diff-panel">
      <div className="audit-diff-heading">
        <div>
          <strong>{diff.changes.length} changed field{diff.changes.length === 1 ? "" : "s"}</strong>
        </div>
        <span className="soft-pill"><History size={13} aria-hidden="true" /> Stored snapshot</span>
      </div>
      <div className="table-wrap">
        <table className="data-table audit-diff-table">
          <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
          <tbody>
            {diff.changes.map((change) => (
              <tr key={change.path}>
                <td><code>{change.path}</code></td>
                <td className="audit-before-value">{formatAuditValue(change.before)}</td>
                <td className="audit-after-value">{formatAuditValue(change.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {diff.truncated ? <p className="audit-truncated">Only the first {diff.changes.length} changed fields are shown.</p> : null}
    </div>
  );
}

export function AuditWorkspace({ focusId }: { focusId?: string }) {
  const initialFilters = { ...emptyFilters, documentId: focusId ?? "" };
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [query, setQuery] = useState<Filters>(initialFilters);
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState<AuditMeta>({ collections: [], users: [] });
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, pages: 0 });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [metaError, setMetaError] = useState("");

  useEffect(() => {
    apiFetch<AuditMeta>("/api/audit-logs/meta")
      .then(setMeta)
      .catch((caught) => setMetaError(caught instanceof Error ? caught.message : "Unable to load audit filters"));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value) search.set(key, value);
      }
      search.set("page", String(page));
      search.set("limit", "25");
      const result = await apiFetch<AuditResponse>(`/api/audit-logs?${search.toString()}`);
      setRows(result.data);
      setPagination(result.pagination);
      setExpanded(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load audit events");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [page, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = () => {
    setPage(1);
    setQuery({ ...draft, documentId: draft.documentId.trim() });
  };

  const reset = () => {
    setDraft(emptyFilters);
    setQuery(emptyFilters);
    setPage(1);
  };

  const hasFilters = Object.values(query).some(Boolean);
  const focusedRows = rows.filter((row) => isFocusedCollection(row.collectionName)).length;

  return (
    <main className="page-wrap">
      <div className="page-heading record-heading">
        <div>
          <h1>Audit trail</h1>
          <p className="subtitle">Filter immutable before and after snapshots, including focused diffs for invoices and production runs.</p>
        </div>
        <div className="heading-actions">
          <span className="soft-pill"><History size={14} aria-hidden="true" /> Append-only history</span>
        </div>
      </div>

      <section className="panel audit-filter-panel">
        <div className="panel-header">
          <h2>Find a change</h2>
          <span className="soft-pill"><Filter size={13} aria-hidden="true" /> Collection, document, user, date</span>
        </div>
        <div className="audit-filter-grid">
          <div className="field">
            <label htmlFor="audit-collection">Collection</label>
            <select id="audit-collection" className="select-control" value={draft.collectionName} onChange={(event) => setDraft((current) => ({ ...current, collectionName: event.target.value }))}>
              <option value="">All collections</option>
              {meta.collections.map((collection) => <option key={collection} value={collection}>{collectionLabel(collection)}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="audit-document">Document id</label>
            <input id="audit-document" className="text-control" value={draft.documentId} onChange={(event) => setDraft((current) => ({ ...current, documentId: event.target.value }))} placeholder="24-character MongoDB id" />
          </div>
          <div className="field">
            <label htmlFor="audit-user">User</label>
            <select id="audit-user" className="select-control" value={draft.userId} onChange={(event) => setDraft((current) => ({ ...current, userId: event.target.value }))}>
              <option value="">All users</option>
              {meta.users.map((user) => <option key={user._id} value={user._id}>{user.name ?? user.email ?? user._id}{user.role ? ` · ${user.role}` : ""}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="audit-action">Action</label>
            <select id="audit-action" className="select-control" value={draft.action} onChange={(event) => setDraft((current) => ({ ...current, action: event.target.value }))}>
              <option value="">All actions</option>
              <option value="create">Created</option>
              <option value="update">Updated</option>
              <option value="cancel">Cancelled</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="audit-from">From</label>
            <input id="audit-from" className="text-control" type="date" value={draft.from} onChange={(event) => setDraft((current) => ({ ...current, from: event.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="audit-to">To</label>
            <input id="audit-to" className="text-control" type="date" value={draft.to} onChange={(event) => setDraft((current) => ({ ...current, to: event.target.value }))} />
          </div>
        </div>
        <div className="audit-filter-actions">
          <button type="button" className="primary-button" onClick={apply} disabled={loading}><Filter size={15} aria-hidden="true" /> Apply filters</button>
          <button type="button" className="text-button" onClick={reset} disabled={loading}><RotateCcw size={14} aria-hidden="true" /> Reset</button>
          <span className="audit-filter-summary">{pagination.total} event{pagination.total === 1 ? "" : "s"}{hasFilters ? " match these filters" : " recorded"}{focusedRows ? ` · ${focusedRows} focused edit${focusedRows === 1 ? "" : "s"} on this page` : ""}</span>
        </div>
      </section>

      {metaError || error ? <div className="inline-error" role="alert">{metaError || error}</div> : null}

      <section className="panel audit-list-panel">
        <div className="panel-header">
          <h2>Change log</h2>
          <span className="soft-pill">{loading ? "Loading…" : `Page ${pagination.page} of ${Math.max(pagination.pages, 1)}`}</span>
        </div>

        {loading && !rows.length ? <div className="audit-empty"><History size={22} /><span>Loading audit events…</span></div> : null}
        {!loading && !rows.length ? <div className="audit-empty"><History size={22} /><span>No audit events match these filters.</span></div> : null}

        {rows.length ? (
          <div className="table-wrap">
            <table className="data-table audit-table">
              <thead>
                <tr><th>When</th><th>Collection</th><th>Action</th><th>Document</th><th>User</th><th><span className="sr-only">Inspect</span></th></tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const user = auditUser(row);
                  const open = expanded === row._id;
                  const focused = isFocusedCollection(row.collectionName);
                  return (
                    <Fragment key={row._id}>
                      <tr className={focused ? "audit-focused-row" : undefined}>
                        <td className="audit-when">{formatAuditDate(row.at)}</td>
                        <td>
                          <div className="audit-collection-cell">
                            <strong>{collectionLabel(row.collectionName)}</strong>
                            {focused ? <span className="audit-focus-badge">focused</span> : null}
                          </div>
                        </td>
                        <td><span className={`audit-action audit-action-${row.action}`}>{row.action === "cancel" ? "cancelled" : row.action}</span></td>
                        <td><code className="audit-document-id" title={row.documentId}>{row.documentId}</code></td>
                        <td>
                          {user ? <div className="audit-user-cell"><strong>{user.name ?? user.email ?? user._id}</strong>{user.role ? <small>{user.role}</small> : null}</div> : <span className="muted">System</span>}
                        </td>
                        <td className="audit-inspect-cell">
                          <button type="button" className="text-button" onClick={() => setExpanded(open ? null : row._id)} aria-expanded={open}>
                            {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />} {open ? "Hide diff" : "Inspect diff"}
                          </button>
                        </td>
                      </tr>
                      {open ? <tr className="audit-diff-row"><td colSpan={6}><AuditDiffDetails row={row} /></td></tr> : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="audit-pagination">
          <button type="button" className="text-button" onClick={() => setPage((current) => Math.max(current - 1, 1))} disabled={loading || page <= 1}><ChevronLeft size={14} aria-hidden="true" /> Previous</button>
          <span>{pagination.total} total · 25 per page</span>
          <button type="button" className="text-button" onClick={() => setPage((current) => Math.min(current + 1, Math.max(pagination.pages, 1)))} disabled={loading || page >= pagination.pages}>Next <ChevronRight size={14} aria-hidden="true" /></button>
        </div>
      </section>
    </main>
  );
}
