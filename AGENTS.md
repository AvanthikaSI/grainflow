# Grainflow Engineering & Design Instructions

## Installed Design Skills

Workspace design skills are installed in `.agents/skills/`:
- `design-taste-frontend` (Taste Skill)
- `emil-design-eng`, `animate`, `animation-performance`, `break-ui`, `choreograph`, `improve-animations`, `mobile-native`, `review-animations` (Emil Kowalski design engineering suite)
- `impeccable` (Impeccable UI craft, audit & polish)
- `web-design-guidelines` (Vercel Web Interface Guidelines)
- `awesome-design-md` (curated `DESIGN.md` specifications)

## Mandatory UI Guidelines

When creating or modifying any UI in `app/` or `src/components/`:
1. Follow `DESIGN.md` at the repository root as the authoritative visual system.
2. Never add uppercase eyebrow kickers above headings, simultaneous border + shadow ghost cards, `transition: all`, or sub-12px body/table text.
3. Use `tabular-nums` on all numerical readouts, quantities, and currency columns.
4. Keep transitions under 200ms with `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`), gate hover states behind `@media (hover: hover) and (pointer: fine)`, provide `scale(0.97)` `:active` feedback, and honor `prefers-reduced-motion`.
5. Associate every `<label>` via `htmlFor`/`id`, provide `aria-label` on icon-only buttons, set `type="button"` on non-submit buttons, and maintain `16px` input font sizes on touch devices.
