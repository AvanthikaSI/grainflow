"use client";

import { useMemo, useState } from "react";
import { Check, ClipboardCheck, Pencil, Sparkles } from "lucide-react";
import {
  initialFormValues,
  validateFormValues,
  type FormField,
  type FormReview,
  type FormSchema,
  type FormValues,
} from "@/src/lib/chat-form";

function FieldLabel({ field, id }: { field: FormField; id: string }) {
  return (
    <label className="gf-form-label" htmlFor={id}>
      {field.label}
      {field.required ? <span className="gf-form-required" aria-hidden="true"> *</span> : null}
    </label>
  );
}

function FieldHelp({ field, id, error }: { field: FormField; id: string; error?: string }) {
  const helpId = `${id}-help`;
  if (error) {
    return <p className="gf-form-error" id={helpId} role="alert">{error}</p>;
  }
  if (!field.help && !field.patternHelp) return null;
  return <p className="gf-form-help" id={helpId}>{field.help ?? field.patternHelp}</p>;
}

/** Guided multi-field form rendered from the assistant's `collect_form` schema. */
export function FormCard({
  form,
  initialValues,
  disabled,
  onSubmit,
  onCancel,
  compact = false,
}: {
  form: FormSchema;
  initialValues?: FormValues;
  disabled: boolean;
  onSubmit: (values: FormValues) => void;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const [values, setValues] = useState<FormValues>(() => initialFormValues(form, initialValues));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const descriptors = useMemo(() => form.fields.map((field, index) => {
    const id = `${form.id}-${field.key}-${index}`;
    return { field, id, helpId: `${id}-help` };
  }), [form]);

  const set = (key: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const submit = () => {
    const result = validateFormValues(form, values);
    if (!result.valid) {
      setErrors(result.errors);
      const firstKey = Object.keys(result.errors)[0];
      if (firstKey) {
        window.setTimeout(() => document.getElementById(`${form.id}-${firstKey}-${form.fields.findIndex((f) => f.key === firstKey)}`)?.focus(), 0);
      }
      return;
    }
    setErrors({});
    onSubmit(result.values);
  };

  return (
    <form
      className={`gf-chat-card gf-form-card${compact ? " is-compact" : ""}`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="gf-form-head">
        <span className="gf-form-icon" aria-hidden="true"><ClipboardCheck size={16} /></span>
        <div className="gf-form-head-copy">
          <p className="gf-chat-card-title">{form.title}</p>
          {form.description ? <p className="gf-form-intent">{form.description}</p> : null}
        </div>
      </div>

      {form.intent ? (
        <p className="gf-form-notice">
          <Sparkles size={13} aria-hidden="true" />
          <span>{form.intent}</span>
        </p>
      ) : null}

      <div className="gf-form-grid">
        {descriptors.map(({ field, id, helpId }) => {
          const error = errors[field.key];
          const describedBy = error || field.help || field.patternHelp ? helpId : undefined;
          const common = {
            id,
            "aria-invalid": Boolean(error),
            "aria-describedby": describedBy,
            disabled,
          };

          return (
            <div className={`gf-form-field${field.type === "textarea" ? " is-wide" : ""}${field.type === "boolean" ? " is-boolean" : ""}`} key={id}>
              {field.type === "boolean" ? (
                <label className="gf-form-check" htmlFor={id}>
                  <input
                    type="checkbox"
                    checked={Boolean(values[field.key])}
                    onChange={(event) => set(field.key, event.target.checked)}
                    disabled={disabled}
                    id={id}
                  />
                  <span>{field.label}</span>
                </label>
              ) : (
                <>
                  <FieldLabel field={field} id={id} />
                  {field.type === "textarea" ? (
                    <textarea
                      {...common}
                      rows={3}
                      placeholder={field.placeholder}
                      value={String(values[field.key] ?? "")}
                      onChange={(event) => set(field.key, event.target.value)}
                    />
                  ) : field.type === "select" ? (
                    <select {...common} value={String(values[field.key] ?? "")} onChange={(event) => set(field.key, event.target.value)}>
                      <option value="">Select…</option>
                      {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  ) : field.type === "multiselect" ? (
                    <div className="gf-form-options" role="group" aria-label={field.label}>
                      {(field.options ?? []).map((option) => {
                        const selected = Array.isArray(values[field.key]) && (values[field.key] as string[]).includes(option);
                        return (
                          <label className={`gf-form-chip${selected ? " is-selected" : ""}`} key={option}>
                            <input
                              type="checkbox"
                              checked={selected}
                              disabled={disabled}
                              onChange={() => {
                                const current = Array.isArray(values[field.key]) ? values[field.key] as string[] : [];
                                set(field.key, selected ? current.filter((item) => item !== option) : [...current, option]);
                              }}
                            />
                            {option}
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <input
                      {...common}
                      type={field.type === "paisa" || field.type === "number" || field.type === "integer" ? "number" : field.type === "date" ? "date" : "text"}
                      step={field.type === "paisa" ? "0.01" : field.type === "number" ? "any" : field.type === "integer" ? "1" : undefined}
                      min={field.min}
                      max={field.max}
                      placeholder={field.placeholder ? (field.type === "paisa" ? `₹ ${field.placeholder}` : field.placeholder) : field.type === "paisa" ? "₹ 0.00" : undefined}
                      value={values[field.key] === undefined || values[field.key] === null ? "" : String(values[field.key])}
                      onChange={(event) => set(field.key, event.target.value)}
                      inputMode={field.type === "paisa" || field.type === "number" || field.type === "integer" ? "decimal" : undefined}
                    />
                  )}
                </>
              )}
              <FieldHelp field={field} id={id} error={error} />
            </div>
          );
        })}
      </div>

      <div className="gf-chat-card-actions">
        {onCancel ? (
          <button type="button" className="gf-chat-btn" disabled={disabled} onClick={onCancel}>Cancel</button>
        ) : null}
        <button type="submit" className="gf-chat-btn gf-chat-btn-primary" disabled={disabled}>
          <Check size={14} aria-hidden="true" /> {form.submitLabel ?? "Review details"}
        </button>
      </div>
    </form>
  );
}

/** Read-only review of everything the user entered, with an edit path. */
export function ReviewCard({
  review,
  disabled,
  onConfirm,
  onEdit,
  onCancel,
}: {
  review: FormReview;
  disabled: boolean;
  onConfirm: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="gf-chat-card gf-review-card" role="group" aria-label="Review the details">
      <div className="gf-form-head">
        <span className="gf-form-icon is-review" aria-hidden="true"><Check size={16} /></span>
        <div className="gf-form-head-copy">
          <p className="gf-chat-card-title">Review before we proceed</p>
          <p className="gf-form-intent">
            {review.form.intent ?? "Check every value below. You can edit anything before I write it."}
          </p>
        </div>
      </div>

      {review.form.description ? <p className="gf-form-notice">{review.form.description}</p> : null}

      <dl className="gf-review-list">
        {review.fields.map((field) => (
          <div className="gf-review-row" key={field.key}>
            <dt>{field.label}</dt>
            <dd className="tabular-nums">{field.value}</dd>
          </div>
        ))}
      </dl>

      <div className="gf-chat-card-actions is-wrap">
        <button type="button" className="gf-chat-btn gf-chat-btn-primary" disabled={disabled} onClick={onConfirm}>
          <Check size={14} aria-hidden="true" /> Looks good — proceed
        </button>
        <button type="button" className="gf-chat-btn" disabled={disabled} onClick={onEdit}>
          <Pencil size={13} aria-hidden="true" /> Edit details
        </button>
        <button type="button" className="gf-chat-btn is-quiet" disabled={disabled} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
