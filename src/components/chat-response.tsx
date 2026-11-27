"use client";

import { useId, useRef } from "react";
import {
  formatMetaText,
  formatPaisa,
  toolCallLabel,
  type RenderBlock,
  type RenderColumn,
  type RenderItem,
  type RenderTone,
} from "@/src/lib/chat-render";

function toneClass(tone: RenderTone | undefined) {
  return tone && tone !== "neutral" ? ` is-${tone}` : "";
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map((item) => displayValue(item)).join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.name || record.label || record.title) return String(record.name ?? record.label ?? record.title);
    return Object.entries(record)
      .map(([key, item]) => `${key.replaceAll("_", " ")}: ${displayValue(item)}`)
      .join(" · ");
  }
  return String(value);
}

/** Single-line, collapsed-by-default trace of thinking and called tool names only. */
export function ReasoningToggle({
  reasoning,
  toolCalls,
}: {
  reasoning?: string;
  toolCalls?: string[];
}) {
  const panelId = useId();
  const details = (reasoning ?? "").trim();
  const tools = toolCalls ?? [];
  if (!details && tools.length === 0) return null;

  return (
    <div className="gf-reasoning">
      <details className="gf-reasoning-details">
        <summary className="gf-reasoning-summary">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
          <span>
            {details ? "Thinking" : `${tools.length} tool call${tools.length === 1 ? "" : "s"}`}
            {details && tools.length ? ` · ${tools.length} tool call${tools.length === 1 ? "" : "s"}` : ""}
          </span>
        </summary>
        <div className="gf-reasoning-body" id={panelId}>
          {details ? <p className="gf-reasoning-text">{details}</p> : null}
          {tools.length ? (
            <ol className="gf-reasoning-tools">
              {tools.map((name, index) => (
                <li key={`${name}-${index}`}>
                  <span className="gf-reasoning-tool-dot" aria-hidden="true" />
                  <span className="gf-reasoning-tool-name">{toolCallLabel(name)}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </details>
    </div>
  );
}

function BlockHeading({ block }: { block: RenderBlock }) {
  if (!block.title && !block.subtitle) return null;
  return (
    <div className="gf-render-heading">
      {block.title ? <h3 className="gf-render-title">{block.title}</h3> : null}
      {block.subtitle ? <p className="gf-render-subtitle">{block.subtitle}</p> : null}
    </div>
  );
}

function RenderCards({ items, carousel = false }: { items: RenderItem[]; carousel?: boolean }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const cards = items.map((item, index) => (
    <article className={`gf-render-card${toneClass(item.tone)}`} key={`${item.title}-${index}`}>
      <p className="gf-render-card-title">{item.title}</p>
      {item.subtitle ? <p className="gf-render-card-subtitle">{item.subtitle}</p> : null}
      {item.description ? <p className="gf-render-card-desc">{item.description}</p> : null}
      {item.meta ? <p className="gf-render-card-meta tabular-nums">{formatMetaText(item.meta)}</p> : null}
    </article>
  ));

  if (!carousel) return <div className="gf-render-card-grid">{cards}</div>;

  return (
    <div className="gf-render-carousel">
      <div className="gf-render-carousel-track" ref={trackRef}>{cards}</div>
      <div className="gf-render-carousel-controls">
        <button
          type="button"
          className="gf-render-nav"
          aria-label="Scroll left"
          onClick={() => trackRef.current?.scrollBy({ left: -240, behavior: "smooth" })}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <button
          type="button"
          className="gf-render-nav"
          aria-label="Scroll right"
          onClick={() => trackRef.current?.scrollBy({ left: 240, behavior: "smooth" })}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
        </button>
      </div>
    </div>
  );
}

/** Renders a structured assistant answer with the component that fits its data. */
export function ChatResponseView({ block }: { block: RenderBlock }) {
  if (block.component === "text") return null;

  if (block.component === "stats") {
    return (
      <div className="gf-render">
        <BlockHeading block={block} />
        <div className="gf-render-stats">
          {(block.stats ?? []).map((stat, index) => (
            <div className={`gf-render-stat${toneClass(stat.tone)}`} key={`${stat.label}-${index}`}>
              <p className="gf-render-stat-label">{stat.label}</p>
              <p className="gf-render-stat-value tabular-nums">{stat.value}</p>
              {stat.note ? <p className="gf-render-stat-note">{stat.note}</p> : null}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (block.component === "table") {
    const columns: RenderColumn[] = block.columns?.length
      ? block.columns
      : Object.keys(block.rows?.[0] ?? {}).map((key) => ({
        key,
        label: key.replaceAll("_", " "),
        paisa: false,
        date: false,
      }));
    return (
      <div className="gf-render">
        <BlockHeading block={block} />
        <div className="gf-render-table-wrap">
          <table className="gf-render-table">
            <thead>
              <tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr>
            </thead>
            <tbody>
              {(block.rows ?? []).map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {columns.map((column) => {
                    const value = row[column.key];
                    const text = column.paisa ? formatPaisa(value) : displayValue(value);
                    const numeric = column.paisa || typeof value === "number";
                    return <td key={column.key} className={numeric ? "tabular-nums" : undefined}>{text}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (block.component === "list") {
    return (
      <div className="gf-render">
        <BlockHeading block={block} />
        <ul className="gf-render-list">
          {(block.items ?? []).map((item, index) => (
            <li key={`${item.title}-${index}`} className={toneClass(item.tone)}>
              <span className="gf-render-list-dot" aria-hidden="true" />
              <span>
                <strong>{item.title}</strong>
                {item.subtitle ? <span className="gf-render-list-sub">{item.subtitle}</span> : null}
                {item.description ? <span className="gf-render-list-desc">{item.description}</span> : null}
              </span>
              {item.meta ? <span className="gf-render-list-meta tabular-nums">{formatMetaText(item.meta)}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (block.component === "accordion") {
    return (
      <div className="gf-render">
        <BlockHeading block={block} />
        <div className="gf-render-accordions">
          {(block.items ?? []).map((item, index) => (
            <details className="gf-render-accordion" key={`${item.title}-${index}`}>
              <summary>
                <span>{item.title}</span>
                {item.meta ? <span className="gf-render-accordion-meta tabular-nums">{formatMetaText(item.meta)}</span> : null}
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </summary>
              {item.subtitle ? <p className="gf-render-accordion-sub">{item.subtitle}</p> : null}
              {item.description ? <p className="gf-render-accordion-desc">{item.description}</p> : null}
            </details>
          ))}
        </div>
      </div>
    );
  }

  if (block.component === "carousel") {
    return (
      <div className="gf-render">
        <BlockHeading block={block} />
        <RenderCards items={block.items ?? []} carousel />
      </div>
    );
  }

  if (block.component === "cards") {
    return (
      <div className="gf-render">
        <BlockHeading block={block} />
        <RenderCards items={block.items ?? []} />
      </div>
    );
  }

  const steps = block.steps ?? [];
  const isTimeline = block.component === "timeline";
  return (
    <div className="gf-render">
      <BlockHeading block={block} />
      <ol className={isTimeline ? "gf-render-timeline" : "gf-render-flow"}>
        {steps.map((step, index) => (
          <li key={`${step.label}-${index}`} className={`is-${step.status ?? "todo"}`}>
            <span className="gf-render-step-marker" aria-hidden="true">
              {!isTimeline && step.status === "done" ? "✓" : index + 1}
            </span>
            <span className="gf-render-step-body">
              <strong>{step.label}</strong>
              {step.description ? <span className="gf-render-step-desc">{step.description}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SuggestionPills({
  suggestions,
  onPick,
  disabled,
}: {
  suggestions: string[];
  onPick: (question: string) => void;
  disabled: boolean;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div className="gf-chat-followups" aria-label="Suggested next questions">
      {suggestions.map((question, index) => (
        <button
          key={`${question}-${index}`}
          type="button"
          className="gf-chat-followup"
          disabled={disabled}
          onClick={() => onPick(question)}
        >
          <span aria-hidden="true">↗</span>
          {question}
        </button>
      ))}
    </div>
  );
}
