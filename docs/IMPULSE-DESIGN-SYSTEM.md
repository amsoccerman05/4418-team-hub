# IMPULSE Design System V2: UI standards

Apply this reference to [Team Hub](https://github.com/amsoccerman05/4418-team-hub), [Inventory](https://github.com/amsoccerman05/4418-inventory), [Finance](https://github.com/amsoccerman05/4418-finance), and [Competition Operations](https://github.com/amsoccerman05/4418-pit-app). It is an implementation and review guide for the suite, not a new component library. Preserve the IMPULSE visual identity and existing behavior.

## Foundations

- Use the existing `design-system.css`, `suite-colors.css` and `tokens.css` where provided. Keep mirrored suite definitions synchronized; use route-scoped styles for app-specific layout. Do not import another UI library merely for styling.
- Typography: DM Sans for body and controls, Manrope for headings. Default body 14px/1.5; page title 28–34px, section 20px, card heading 16px; short labels and hints 12–13px. Use tabular figures for numeric metrics and timestamps. Mobile text inputs/selects use at least 16px to prevent zoom in Safari.
- Spacing: choose from the existing 4px-based scale: `--space-1` 4px, `--space-2` 8px, `--space-3` 12px, `--space-4` 16px, `--space-5` 24px, `--space-6` 32px. Use the existing 20px `--panel-padding` and `--grid-gap` defaults (16px on smaller screens); do not invent more near-identical spacing values. Group controls closely and leave visible space between sections.
- Use the existing semantic palette: `--suite-background`, `--suite-surface`, `--suite-secondary`, `--suite-ink`, `--suite-text`, `--suite-muted`, `--suite-border`, `--suite-input-border`, and `--suite-primary`. Use paired success, warning, danger and info tokens for status. Reserve team brand colors for identity; status must always have a readable text label. Avoid hard-coded light backgrounds or text colors in functional components; test both light and dark themes where available. See [SUITE-COLORS.md](SUITE-COLORS.md) for color provenance and contrast. Do not claim dark-mode support for a workspace that has no complete theme.
- Use shared radius and shadow tokens for cards, controls, and dialogs. Prefer one primary action per section; secondary actions should remain distinguishable without competing for attention.

## Layout and interaction

- Overview first: label the current state, show the immediate action or most important metric, then detail, filters, history and administrative controls. Retain the exact data, permission checks and workflow.
- Metrics: use a consistent label/value/hint order. Align numbers, give long labels room to wrap, and use status color only as reinforcement. Keep date/filter context visible. Use responsive grids with `minmax(0,1fr)` or auto-fit minimums that shrink to 100% of the available width.
- Dense tables, Kanban columns and Gantt charts may scroll within a clearly bounded region; never make an entire phone page scroll sideways. Grids and forms should stack or reflow; don't just shrink desktop text. Use at least 44×44px for key actions and tap targets (including mobile menus, tabs, confirmation and submit controls). Allow a denser row for genuinely desktop-only data views.
- Preserve native form labels, heading order, button/link semantics, visible 3px focus outlines, readable validation, and keyboard navigation. Don't hide an action or rely on hover alone. Aim for WCAG 2.2 AA (4.5:1 normal text, 3:1 large text and non-text boundaries/focus where required); use textual status, reduced-motion preferences, and native controls wherever possible.
- Competition and meeting flows: prioritize current action and confirmed status, preserve disabled/pending/failed states, and never change attendance, scouting, inventory, PO, or permissions as part of visual polish. Never expose student or parent records in examples, tests, screenshots, or documentation.

## Per-change review checklist

- Test the real routes with synthetic fixtures, not production accounts or data. Run the repo build, existing regression tests and new tests relevant to the change.
- Check at 320px and 390px (phones), 768px (tablet), and desktop (1280px or larger). Compare headings, cards, primary controls, dialogs, error and empty states, long names/text, and numeric labels. Check landscape and 200% zoom as feasible.
- Verify no viewport overflow; confirm intentional table/board scrolling stays local. Confirm 44px key control sizes, focus indicators, keyboard/dialog behavior, and status contrast; include dark mode if the app has one.
- Review before/after against existing suite pages. Do not claim a visual check on a device/theme not exercised; report the limitation.

## References

- Primary: [Microsoft Fluent 2 — Layout](https://fluent2.microsoft.design/layout) (4px rhythm, spacing, responsive layouts, tap targets).
- Workflow patterns: [Atlassian — Spacing](https://atlassian.design/foundations/spacing/) (consistent tokens and visual grouping).
- Accessibility: [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/).
