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
  accent-foreground: "theme().accent_foreground"
  solid: "theme().solid"
  solid-foreground: "theme().solid_foreground"
  selected: "theme().selected"
  selection: "theme().selection"
  hover: "theme().hover"
  working: "theme().working"
  blocked: "theme().blocked"
  done: "theme().done"
  idle: "theme().idle"
  diff-add: "theme().ansi2"
  diff-delete: "theme().ansi1"
  diff-modify: "theme().ansi3"
  diff-rename: "theme().ansi4"
typography:
  title: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "15px", fontWeight: 600 }
  ui: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "13px", fontWeight: 400 }
  sm: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "12px", fontWeight: 400 }
  meta: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "12px", fontWeight: 400 }
  xs: { fontFamily: "Inter, system-ui, sans-serif", fontSize: "11px", fontWeight: 500 }
  code: { fontFamily: "JetBrains Mono, monospace", fontSize: "14px", fontWeight: 400 }
rounded: { xs: "2px", sm: "4px", md: "6px", lg: "8px" }
spacing: { xxs: "2px", xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "24px" }
components:
  top-bar: { backgroundColor: "{colors.chrome}", height: "40px", padding: "0 12px" }
  sub-bar: { backgroundColor: "{colors.surface}", height: "36px", padding: "0 12px" }
  footer-bar: { backgroundColor: "{colors.chrome}", height: "34px", padding: "0 12px" }
  button-primary: { backgroundColor: "{colors.solid}", textColor: "{colors.solid-foreground}", rounded: "{rounded.md}", height: "30px" }
  button-secondary: { backgroundColor: "{colors.surface}", textColor: "{colors.foreground}", rounded: "{rounded.md}", height: "30px" }
  button-ghost: { textColor: "{colors.muted}", rounded: "{rounded.md}", height: "30px" }
  button-danger: { backgroundColor: "{colors.diff-delete}", textColor: "{colors.diff-delete}", rounded: "{rounded.md}", height: "30px" }
---

# Design

<!-- impeccable:design-map -->
Name: Markr v2
Colors: chrome theme().chrome, background theme().background, surface theme().surface, raised theme().raised, popover theme().popover, border theme().border, foreground theme().foreground, muted theme().muted, dim theme().dim (+15 more in the frontmatter)
Components (4): button, segmented, diffView.messages, overlays.selectionTip
Full: .impeccable/design-full.md (read a section when you need its detail)
