---
name: Markr v2
description: Operate-mode Herdr GPUI code review, source control, and agent-handoff workspace
colors:
  chrome: "theme().chrome"
  background: "theme().background"
  surface: "theme().surface"
  raised: "theme().raised"
  popover: "theme().popover"
  border: "theme().border"
  foreground: "theme().foreground"
  muted: "theme().muted"
  dim: "theme().dim"
  accent: "theme().accent"
  solid: "theme().solid"
  solid-foreground: "theme().solid_foreground"
  selected: "theme().selected"
  hover: "theme().hover"
  diff-add: "theme().ansi2"
  diff-delete: "theme().ansi1"
  diff-modify: "theme().ansi3"
  diff-rename: "theme().ansi4"
typography:
  title: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "15px", fontWeight: 600 }
  ui: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "13px", fontWeight: 400 }
  sm: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "12px", fontWeight: 400 }
  xs: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "11px", fontWeight: 500 }
  code: { fontFamily: "JetBrains Mono, monospace", fontSize: "14px", fontWeight: 400 }
rounded: { xs: "2px", sm: "4px", md: "6px", lg: "8px" }
spacing: { xxs: "2px", xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "24px" }
components:
  top-bar: { backgroundColor: "{colors.chrome}", height: "40px", padding: "0 12px" }
  sub-bar: { backgroundColor: "{colors.surface}", height: "36px", padding: "0 12px" }
  footer-bar: { backgroundColor: "{colors.chrome}", height: "34px", padding: "0 12px" }
  button-primary: { backgroundColor: "{colors.solid}", textColor: "{colors.solid-foreground}", rounded: "{rounded.md}", height: "26px" }
  button-secondary: { backgroundColor: "{colors.surface}", textColor: "{colors.foreground}", rounded: "{rounded.md}", height: "26px" }
  button-ghost: { textColor: "{colors.muted}", rounded: "{rounded.md}", height: "26px" }
---

## Overview

Operate-mode Herdr GPUI mod (`mods/markr/ui/{tokens,primitives,shell,review,diff,inbox,repos,overlays}.js`). Three routes (**Review**, **Inbox**, **Repos**) inside one reusable `AppShell`.

## Colors

Dynamic `theme()` layers: `chrome` → `surface` → `background` → `raised` → `popover`. Reserve `solid`/`accent` for one primary CTA per screen; use `ansi1..4` strictly for diff `+/-` and status (`14` wash, `38` word-diff).

## Typography

UI sans `11/12/13/15px`; monospace `14px` strictly for diffs, quotes, hashes, refs, and paths. Measure: `680px` threads / `760px` Markdown.

## Layout

4px scale (`2/4/8/12/16/24`). Single `40px` Top Bar (stationary centered tabs via equal flex flanks), `36px` aligned sub-headers, `34px` Footer Bar, persisted `h_resizable` / `resizable_panel` splits (`pane-widths-v2`).

## Elevation & Depth

Flat `1px` `border` hairlines and tonal steps; `shadow_md` on floating overlays only. Zero nested cards; zero colored `border_l` > `1px`.

## Components

- `button`: 4 variants (`primary | secondary | ghost | danger`), unified `26px` compact / `30px` standard height.
- `segmented`: `26px` track (`20px` pill) matching compact button height.
- `diffView.messages`: linear reading-order rows with `1px` hairlines (no left/right bubbles).
- `overlays.selectionTip` & `overlays.annotationForm`: snug selection pill + readable quote preview, `Add to prompt` multi-selection non-sending insert, `Save`, and `Send`.

## Do's and Don'ts

- Keep `v_virtual_list` renderers pure/handler-free (`on_item_click` only).
- Bound scroll containers inside `flex_none()` rows with explicit `h(...)`.
- Short-circuit hidden `resizable_panel` children so `Textarea` never double-mounts.
- Use Herdr SVG icons instead of Unicode glyphs for UI actions.
