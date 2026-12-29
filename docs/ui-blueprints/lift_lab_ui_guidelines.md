# Lift Lab — UI/UX Design Rules & Component Guidelines

This document defines the **hard rules**, **soft rules**, **design tokens**, and **multi-viewport layout patterns** for **Lift Lab** (`justyourcasualbotbot/lift-lab`). It pairs with the three interactive HTML reference mockups stored in this folder:

- `lift_lab_mobile_mockups.html` — Mobile (`< 640px`, 390px reference)
- `lift_lab_split_vertical_mockups.html` — Split Screen / V3 Vertical (`640px–820px` half-screen portrait desktop window)
- `lift_lab_desktop_mockups.html` — Desktop (`>= 1024px`, 1280px+ widescreen)

> **Note for Coding Agents:** All three HTML files retain the top **Interactive Style Debugger** (`Theme`, `Dark/Light`, `Buttons`, `Carousel`, and viewport width switcher on Split Vertical) strictly as a live reference tool. **Do not include the debugger toolbar in production app routes.** Implement the default **`Mono + Accents`** theme and **`Soft`** borderless buttons unless a user preference toggle is explicitly built into Settings.

---

## 1. Hard Rules (Non-Negotiable Invariants)

1. **Tonal Surface Layering Over Borders**
   - Establish hierarchy through layered background surfaces (`--app-bg` → `--surface-1` → `--surface-2` → `--surface-3`), **not** high-contrast card borders.
   - Default `--card-border` is `transparent` in `Mono + Accents` and `Monochrome`.
2. **Softened Monochrome Chrome (No Stark `#000000` or `#FFFFFF`)**
   - Never use pure `#000` backgrounds or stark `#fff` fills/text in dark mode; use dulled matte charcoal (`#121316`, `#1b1d22`, `#252830`) and muted silver-grey (`#b8beca`, `#d5d9e2`).
   - Never use harsh pitch-black surfaces or text in light mode; use dulled cool slate (`#eaecf0`, `#f6f7f9`, `#323640`, `#454b58`).
3. **Semantic Color Restraint (`Mono + Accents` Default)**
   - Keep all structural chrome, navigation, cards, primary CTAs, and standard buttons strictly monochrome.
   - Reserve chromatic color **exclusively** for high-signal telemetry and status:
     - **Online / Offline status dot**: Emerald green (`--success`) when online/synced, soft coral red (`--danger`) when offline/disconnected.
     - **System & guardrail status labels**: `Hydrated`, `Active`, `Optimal` (`--success`), `Approaching` (`--warning`), `Over-trained` / `Offline` (`--danger`), `Under-trained` / percentage chips (`--info`).
     - **Metrics & Data Visualizations**: Progress bars (`--metric-bar`), 7-day volume sparklines, and muscle volume guardrail meters.
4. **Full-Fill Active Navigation Tabs (No Pill Highlight)**
   - Active navigation tabs (Mobile bottom bar, Split Screen compact top bar, Desktop left sidebar) must fill the **entire tab surface** with `--accent` and `--accent-fg` text. Do not use floating inner pills or bottom-only underlines for primary app navigation.
5. **Borderless Default Buttons**
   - Primary and secondary buttons use solid tonal background fills (`--accent` / `--surface-2`) with zero border by default.
6. **Edge-Peeking Horizontal Carousels (No Arrows, No Sliders)**
   - For horizontal selectors (Exercise Registry category filters, Hypertrophy Block split days), **never** render left/right arrow buttons or a scrollbar/progress slider underneath.
   - Signal scrollability naturally by sizing items so the next card/item **peeks off the right edge** alongside a subtle right-edge gradient fade.
7. **Tabular Numerals for All Gym & Telemetry Metrics**
   - Apply `font-variant-numeric: tabular-nums` to all weights (`kg`/`lb`), sets, reps, RIR, weekly set counts, percentages, timestamps, and sparkline values so numbers never jitter when updated.
8. **Clear Dividers Without Heavy Boxes**
   - Inside grouped lists (Recent Sessions, Local-First Engine key-value rows, Exercise Registry rows), use subtle `1px` `--row-divider` hairlines (`rgba(255,255,255,0.06)` dark / `rgba(40,44,52,0.07)` light) rather than nested bordered boxes.

---

## 2. Soft Rules (Flexible Guidelines — Adapt Per Context)

1. **Selective Borders Where Functional**
   - Borders are allowed when they improve affordance or state clarity:
     - **Form inputs & textareas**: Subtle `--input-border` at rest; clearer ring/border on `:focus`, validation error (`--danger`), or disabled states.
     - **Explicitly outlined actions**: Use the `Soft Outline` button style sparingly for low-emphasis destructive or tertiary actions when a tonal fill blends too closely with its parent surface.
     - **Optional Crisp Modular / high-contrast mode**: Only if exposed as a user theme preference.
2. **Button Style Variants (Debugger Reference)**
   - Default is **`Soft`** (`border-radius: 10px–12px`, borderless tonal fill).
   - `Pill`, `Sharp`, `Tactile 3D`, and `Soft Outline` are documented in the debugger as optional style presets; keep one consistent button style across the entire app rather than mixing radii arbitrarily.
3. **Carousel / Selector Variants**
   - Default is **`Underline Tabs`** everywhere *(lead decision, `2026-12-30`; it was `Wise Cards`)*: flat text with an accent line under the active item, so a selector does not look like a row of buttons. While there are more items, the right edge always cuts through the text of one: the gaps widen a little when the edge would fall between two *(lead decision, `2026-12-30`)*. A fade at the left shows that there is something to go back to, and a mouse can drag the strip. Hard rule 6 still holds, and the primary navigation keeps its full fill (hard rule 4).
   - **`Wise Cards`** (compact elevated cards) were the first default.
   - **`Peek Pills`** work well for quick filter rows (e.g., Exercise Registry movement patterns).
   - **`Metric Tiles`** can be used on dense data screens when vertical height is tight.
4. **Card Density & Grouping**
   - Group closely related stats (e.g., Weekly Sets + 7-day sparkline) into a single card rather than spawning many tiny 1-metric cards.
   - On taller forms (`Create Program`), group fields into logical sections (Program Identity, Mesocycle Structure, Split Days & Exercise Slots) with generous outer spacing (`16px–24px`) and tighter internal field spacing (`10px–12px`).

---

## 3. Core Design Tokens (`Mono + Accents` — Default Theme)

```css
/* Dark Mode (Default) */
[data-direction="mono-accent"][data-mode="dark"] {
  --app-bg: #121316;
  --sidebar-bg: #16181c;      /* Desktop sidebar / Split top bar */
  --surface-1: #1b1d22;       /* Primary cards */
  --surface-2: #252830;       /* Nested tiles, secondary buttons, hover */
  --surface-3: #30343e;       /* Elevated interactive states */
  --card-border: transparent;
  --row-divider: rgba(255, 255, 255, 0.06);
  --input-bg: #17191e;
  --input-border: rgba(255, 255, 255, 0.11);

  --text-main: #d5d9e2;
  --text-muted: #8f95a3;
  --text-subtle: #666c78;

  --accent: #b8beca;          /* Active nav fill & primary CTA bg */
  --accent-fg: #14161a;       /* Text on --accent */
  --accent-soft: rgba(184, 190, 202, 0.14);

  /* Semantic-Only Accents (Dots, Status Labels, Metrics/Graphs) */
  --metric-bar: #38bdf8;
  --info: #38bdf8;
  --success: #34d399;
  --warning: #fbbf24;
  --danger: #f87171;
}

/* Light Mode */
[data-direction="mono-accent"][data-mode="light"] {
  --app-bg: #eaecf0;
  --sidebar-bg: #f1f3f6;
  --surface-1: #f6f7f9;
  --surface-2: #e2e5eb;
  --surface-3: #d3d7e0;
  --card-border: transparent;
  --row-divider: rgba(40, 44, 52, 0.07);
  --input-bg: #eef0f4;
  --input-border: rgba(40, 44, 52, 0.12);

  --text-main: #323640;
  --text-muted: #616775;
  --text-subtle: #828998;

  --accent: #454b58;
  --accent-fg: #f4f5f7;
  --accent-soft: rgba(69, 75, 88, 0.11);

  /* Semantic-Only Accents */
  --metric-bar: #0284c7;
  --info: #0284c7;
  --success: #059669;
  --warning: #d97706;
  --danger: #dc2626;
}
```

### Reference Themes Included in the Debugger
- `mono-accent` (**Primary / Default**): Softened monochrome chrome + semantic colors on dots, status badges, and metrics.
- `monochrome`: Pure softened monochrome across all elements (no chromatic accents).
- `tonal`: Tonal Obsidian (slate-blue dark/light palette with electric blue accent).
- `tactile`: Tactile Gym (warm charcoal + amber/terracotta accent).
- `crisp`: Crisp Modular (higher-definition surfaces with subtle structural borders).

---

## 4. Responsive Layout Matrix (3 Viewport Classes)

| Feature | Mobile (`< 640px`) | Split Screen / V3 Vertical (`640px–820px`) | Desktop (`>= 1024px`) |
| :--- | :--- | :--- | :--- |
| **Navigation** | Fixed bottom tab bar (full-fill active tab) | Compact top bar: brand + status on row 1, full-fill 5-tab bar on row 2 (Overview, Programs, Registry, Create, Analytics) *(lead decision, `2026-12-30`; it was 4 tabs)* | Persistent left sidebar (`240px`) with full-fill active nav items + bottom Local-First status footer |
| **Overview** | Single-column vertical stack: Hero Next Session → Weekly Sets → Local-First Engine → Recent Sessions | Hero card with 2×2 exercise preview grid → 2-col (`Weekly Sets` + `Local-First Engine`) → full-width `Recent Sessions` | 12-col bento grid: 8-col Hero + 4-col Weekly Sets/Engine on top, full-width or split Recent Sessions & Guardrails below |
| **Programs & Guardrails** | Split-day horizontal carousel → active day slots → stacked Muscle Volume Guardrails | Split-day horizontal carousel → active day slots → 2-column Muscle Volume Guardrails grid | 2-column layout: left program authoring & split-day slots, right sticky Muscle Volume Guardrails rail |
| **Exercise Registry** | Search bar → category carousel → vertical exercise list with expandable Equipment Profiles & Pinned Form Notes | Search bar + category carousel → stacked list/detail or compact 2-pane split depending on width | 2-pane master-detail: scrollable searchable exercise list on left, persistent detail editor (Equipment Setup Profiles, Pinned Form Notes) on right |
| **Create Program** | Single-column stepped/sectioned form with sticky bottom Save CTA | Sectioned form with compact inline summary strip and 2-col numeric inputs (`history_window_x`, weeks, RIR) | 2-column layout: form builder on left, sticky live Program Summary & Guardrail preview rail on right |

---

## 5. Typography, Spacing & Interaction Standards

- **Font Stack**: `Inter` (UI prose & headings) + monospace (`JetBrains Mono` / `ui-monospace`) for Dexie store names, WASM policy readouts, and numeric badges.
- **Spacing Scale**: `4px` base unit (`8px` tight, `12px` inner card gap, `16px` standard card padding & grid gutter, `20px–24px` section separation).
- **Radii**:
  - Outer cards: `14px–16px`
  - Nested tiles / exercise rows: `10px–12px`
  - Default `Soft` buttons & inputs: `10px`
  - Status badges / tags: `6px–8px` (or `999px` for small dots/pills)
- **Transitions**: Animate color, background, and opacity cleanly (`150ms ease`). **Do not animate `border-radius`** on theme/style switches to avoid mid-transition shape artifacts.
- **Tap & Click Targets**: Minimum `40px–44px` height on mobile interactive controls; `34px–38px` minimum on desktop/split-screen controls.

---

## 6. Checklist for New Pages & Components

Before shipping a new Lift Lab screen or component, verify:
- [ ] Uses `--surface-1` / `--surface-2` layering with `transparent` card borders by default.
- [ ] Chromatic colors appear **only** on online/offline status dots, status labels, and metric bars/graphs.
- [ ] Primary navigation uses full-fill active tab styling across Mobile, Split Vertical, and Desktop.
- [ ] Horizontal selectors peek off the right edge with no arrows and no bottom slider.
- [ ] All weights, sets, reps, RIR, and counts use `tabular-nums`.
- [ ] Tested in both **Dark** and **Light** modes under `Mono + Accents`, and across `<640px`, `640px–820px`, and `>=1024px`.
