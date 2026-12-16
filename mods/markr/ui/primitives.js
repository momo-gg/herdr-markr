import {
  SPACE, RADIUS, ALPHA, iconDirs, tint, sizes, controlHeight, barHeight,
  formatCount, toneColor, agentName, sendable, sendKey,
} from "./tokens.js";

export function createPrimitives(env) {
  const { div, svg, h_flex, v_flex, Input, v_virtual_list, Scrollbar, Select, Popup, settings, window: win } = env;

  const sz = () => sizes(settings);
  const ctrlH = (size = "md") => controlHeight(settings, size);
  const barH = (kind = "top") => barHeight(settings, kind);
  const isReducedMotion = () => Boolean(env.reducedMotion?.());

  const icon = (name, px = 14) =>
    svg("mods/" + (iconDirs[name] || "workspace-chrome") + "/" + name + ".svg").size(px).flex_none();

  const spinner = (px = 14, color = null) => {
    const el = icon("spinner", px);
    if (color) el.text_color(color);
    if (!isReducedMotion() && typeof el.spin === "function") el.spin(900);
    return el;
  };

  const divider = (t, h = 16) => div().flex_none().w(1).h(h).mx(SPACE.xs).bg(t.border);

  const gap = () => div().flex_1().min_w(0);

  const label = (text, color) => div().text_color(color).truncate().child(String(text ?? ""));

  const meta = (text, t) => label(text, t.muted).text_size(sz().sm);

  const heading = (text, t) => {
    const el = div().min_w(0).truncate().font_semibold().text_size(sz().title)
      .when(Boolean(t), e => e.text_color(t.foreground)).child(text);
    if (typeof el.role === "function") el.role("heading");
    return el;
  };

  const sectionLabel = (text, t) =>
    div().text_size(sz().xs).font_semibold().text_color(t.muted).child(text);

  const keycap = (text, t) =>
    div().text_size(sz().xs).px(SPACE.xs).py(SPACE.xxs).bg(t.raised).border_1().border_color(t.border)
      .rounded(RADIUS.sm).text_color(t.foreground).font_medium().child(text);

  const badge = (text, color, bg) =>
    div().flex_none().px(SPACE.xs).py(SPACE.xxs).rounded(RADIUS.sm).text_size(sz().xs)
      .font_medium().text_color(color).bg(bg).child(String(text));

  const statusDot = (color, px = 7, pulse = false) => {
    const dot = div().size(px).rounded_full().flex_none().bg(color);
    if (pulse && !isReducedMotion() && typeof dot.loop === "function") {
      dot.loop("opacity", { from: 0.45, to: 1, period: 1600 });
    }
    return dot;
  };

  /**
   * Attach standard keyboard activation (Enter / Space) on custom interactive rows/buttons.
   */
  const keyActivate = fn => ({ key }, cx) => {
    if (key === "enter" || key === "space") {
      fn(cx);
      cx.stop_propagation();
      cx.notify();
    }
  };

  const toolbar = (id, name) =>
    h_flex().id(id).role("toolbar").accessibility_label(name).items_center().flex_none().gap(SPACE.xs);

  /**
   * Standardized button with explicit variants, keyboard tab stops, focus rings,
   * and ARIA states:
   * - primary: solid accent CTA
   * - secondary: framed surface control (default when `secondary: true`)
   * - ghost: quiet borderless control
   * - danger: destructive emphasis
   */
  function button(t, id, text, action, options = {}) {
    const {
      variant,
      active = false,
      primary = false,
      secondary = false,
      danger = false,
      off = false,
      tip,
      glyph,
      glyphRight = null,
      compact = false,
      small = false,
      badgeText = null,
      spinning = false,
    } = options;

    const kind = variant || (primary ? "primary" : danger ? "danger" : secondary ? "secondary" : "ghost");
    const fontSize = small ? sz().sm : sz().ui;
    const height = compact ? ctrlH("sm") : ctrlH("md");
    const iconOnly = !text && Boolean(glyph) && !badgeText;
    const accessibleName = text && tip && !tip.startsWith(text) ? text + ". " + tip : tip || text || id;

    let fg = t.muted;
    let bg = null;
    let border = null;
    let hoverBg = t.hover;
    let hoverFg = t.foreground;

    if (off) {
      fg = t.dim;
      if (kind === "secondary") { bg = t.surface; border = t.border; }
      else if (kind === "primary") { bg = t.raised; border = t.border; }
    } else if (kind === "primary") {
      fg = t.solid_foreground;
      bg = t.solid;
      hoverBg = t.accent;
      hoverFg = t.accent_foreground || t.solid_foreground;
    } else if (kind === "danger") {
      fg = toneColor(t, "error");
      bg = tint(fg, ALPHA.badge);
      border = tint(fg, ALPHA.dangerBorder);
      hoverBg = tint(fg, ALPHA.hover);
      hoverFg = fg;
    } else if (kind === "secondary") {
      fg = t.foreground;
      bg = active ? t.selected : t.surface;
      border = active ? t.accent : t.border;
      hoverBg = t.hover;
      hoverFg = t.foreground;
    } else {
      // ghost
      fg = active ? t.foreground : t.muted;
      bg = active ? t.selected : null;
      hoverBg = t.hover;
      hoverFg = t.foreground;
    }

    const focusBorder = kind === "primary" || border === t.accent ? t.foreground : t.accent;
    const isToggle = options.active !== undefined;

    const el = h_flex().id(id).role("button").disabled(Boolean(off))
      .when(isToggle, e => e.aria_selected(Boolean(active)))
      .accessibility_label(accessibleName)
      .h(height).rounded(RADIUS.md).flex_none().items_center().gap(SPACE.xs)
      .border_1().border_color(border || tint(t.foreground, ALPHA.clear))
      .text_size(fontSize).font_medium().text_color(fg);

    if (iconOnly) el.w(height).px(0).justify_center();
    else el.px(compact ? SPACE.sm : SPACE.md);

    if (bg) el.bg(bg);
    if (tip) el.tooltip(tip);

    if (!off) {
      el.tab_index(0).cursor_pointer()
        .hover(s => s.bg(hoverBg).text_color(hoverFg))
        .focus(s => s.border_color(focusBorder))
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_click((_, cx) => { action(cx); cx.notify(); })
        .on_key_down(keyActivate(action));
    }

    if (glyph) {
      const iconPx = compact ? 13 : 14;
      el.child(spinning || glyph === "spinner" ? spinner(iconPx) : icon(glyph, iconPx));
    }
    if (text) el.child(text);
    if (glyphRight) el.child(icon(glyphRight, compact ? 11 : 12));
    if (badgeText != null && badgeText !== "" && badgeText !== 0) {
      el.child(
        div().px(SPACE.xs).py(SPACE.xxs).rounded(RADIUS.sm).text_size(sz().xs).font_medium()
          .bg(kind === "primary" ? tint(t.solid_foreground, "24") : t.raised)
          .text_color(kind === "primary" ? t.solid_foreground : active ? t.foreground : t.muted)
          .child(String(badgeText))
      );
    }
    return el;
  }

  function iconButton(t, id, glyph, tip, action, options = {}) {
    return button(t, id, "", action, { compact: true, glyph, tip, ...options });
  }

  function confirmDangerButton(t, id, idleText, armed, onClick, options = {}) {
    const confirmText = options.confirmText || "Confirm delete";
    const { confirmText: _ignored, ...rest } = options;
    return button(t, id, armed ? confirmText : idleText, onClick, {
      compact: true,
      small: true,
      variant: armed ? "danger" : "ghost",
      tip: armed ? "Click again to permanently delete (Esc to cancel)" : (options.tip || idleText),
      ...rest,
    });
  }

  /**
   * Crisp segmented pill group inside a single bordered surface track.
   * Guarantees >= 24px interactive target height (WCAG 2.5.8).
   */
  function segmented(t, id, labelName, items, options = {}) {
    const { fill = false, compact = true, tight = false } = options;
    const pillH = compact ? ctrlH("xs") : ctrlH("sm");
    const padX = tight ? 6 : SPACE.sm;
    const track = h_flex().id(id).role("toolbar").accessibility_label(labelName)
      .p(SPACE.xxs).gap(SPACE.xxs).rounded(RADIUS.md)
      .bg(t.surface).border_1().border_color(t.border).items_center();
    if (!fill) track.flex_none();
    for (const item of items) {
      const active = Boolean(item.active);
      const off = Boolean(item.off);
      const iconOnly = !item.label && Boolean(item.glyph);
      const btn = h_flex().id(item.id).role("button").disabled(off).aria_selected(active)
        .accessibility_label(item.tip || item.label || item.id)
        .h(pillH).gap(SPACE.xs)
        .border_1().border_color(active ? t.border : tint(t.foreground, ALPHA.clear))
        .when(iconOnly, e => e.min_w(pillH).px(SPACE.xs))
        .when(!iconOnly, e => e.px(padX))
        .rounded(RADIUS.sm).items_center().justify_center()
        .text_size(compact ? sz().xs : sz().sm).font_medium()
        .text_color(off ? t.dim : active ? t.foreground : t.muted)
        .when(fill, e => e.flex_1().min_w(0))
        .when(!fill && item.grow, e => e.flex_1().min_w(0))
        .when(active, e => e.bg(t.raised))
        .when(!active && !off, e => e.hover(s => s.bg(t.hover).text_color(t.foreground)))
        .when(!off, e => e.tab_index(0).cursor_pointer()
          .focus(s => s.border_color(t.accent))
          .on_mouse_down("left", (_, cx) => cx.stop_propagation())
          .on_click((_, cx) => { item.onClick?.(cx); cx.notify(); })
          .on_key_down(keyActivate(cx => item.onClick?.(cx))))
        .when(Boolean(item.tip), e => e.tooltip(item.tip))
        .when(Boolean(item.glyph), e => e.child(icon(item.glyph, 13)))
        .when(Boolean(item.label), e => e.child(div().min_w(0).truncate().child(item.label)))
        .when(item.badge != null && item.badge !== 0 && item.badge !== "", e => e.child(
          div().flex_none().px(SPACE.xs).rounded(RADIUS.sm).text_size(sz().xs)
            .bg(active ? tint(t.accent, ALPHA.strong) : t.raised)
            .text_color(active ? t.accent : t.foreground)
            .child(String(item.badge))
        ));
      track.child(btn);
    }
    return track;
  }

  /**
   * Unified search field used across Files sidebar, Branches, and FindBar.
   */
  function searchBox(t, id, state, labelText, options = {}) {
    const { value = "", onClear = null, bg = t.background, flex = true } = options;
    const h = ctrlH("sm");
    return h_flex().id(id).h(h).px(SPACE.sm).gap(SPACE.xs).items_center()
      .rounded(RADIUS.md).bg(bg).border_1().border_color(t.border)
      .when(flex, e => e.flex_1().min_w(0))
      .child(icon("search", 13).text_color(t.muted))
      .child(Input.new(state).flex_1().min_w(0).h(h - 4).text_color(t.foreground).accessibility_label(labelText))
      .when(Boolean(value && onClear), e => e.child(
        h_flex().id(id + "-clear").role("button").accessibility_label("Clear search").tooltip("Clear search")
          .size(Math.max(20, h - 6)).rounded(RADIUS.sm).items_center().justify_center()
          .text_color(t.muted).tab_index(0).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .focus(s => s.border_1().border_color(t.accent))
          .on_mouse_down("left", (_, cx) => cx.stop_propagation())
          .on_click((_, cx) => { onClear(cx); cx.notify(); })
          .on_key_down(keyActivate(onClear))
          .child(icon("x", 12))
      ));
  }

  function stat(t, a, d, columns = false) {
    const size = sz().xs;
    const width = columns ? Math.ceil(2.6 * size) : 0;
    return h_flex().gap(SPACE.xs).flex_none().font_family(sz().mono).text_size(size).font_medium()
      .when(a > 0, e => e.child(label("+" + formatCount(a), toneColor(t, "ok")).min_w(width).text_right()))
      .when(d > 0, e => e.child(label("−" + formatCount(d), toneColor(t, "error")).min_w(width).text_right()));
  }

  function hint(t, message) {
    return div().p(SPACE.lg).text_size(sz().ui).text_color(t.muted).child(message);
  }

  function inlineError(t, message, action = null) {
    const err = toneColor(t, "error");
    return h_flex().role("alert").px(SPACE.md).py(SPACE.sm).gap(SPACE.sm).items_center()
      .rounded(RADIUS.md).bg(tint(err, ALPHA.subtle)).border_1().border_color(tint(err, ALPHA.border))
      .child(icon("alert", 14).text_color(err))
      .child(div().flex_1().min_w(0).text_size(sz().sm).text_color(t.foreground).child(String(message ?? "")))
      .when(Boolean(action), e => e.child(action));
  }

  function inlineWarning(t, message) {
    const warn = toneColor(t, "warn");
    return h_flex().role("status").px(SPACE.md).py(SPACE.xs).gap(SPACE.xs).items_center()
      .rounded(RADIUS.md).bg(tint(warn, ALPHA.subtle)).border_1().border_color(tint(warn, ALPHA.border))
      .child(icon("alert", 13).text_color(warn))
      .child(div().flex_1().min_w(0).text_size(sz().sm).text_color(t.foreground).child(String(message ?? "")));
  }

  function emptyState(t, { glyph = "files", title, description, actions = [], spinning = false }) {
    const box = v_flex().flex_1().min_w(0).justify_center().items_center().p(SPACE.xl).gap(SPACE.sm)
      .child((spinning || glyph === "spinner" ? spinner(24, t.muted) : icon(glyph, 24).text_color(t.muted)))
      .child(div().font_semibold().text_size(sz().title).text_color(t.foreground).child(title));
    if (description) {
      box.child(div().max_w(440).text_center().text_size(sz().sm).text_color(t.muted).child(description));
    }
    if (actions.length) {
      box.child(h_flex().pt(SPACE.xs).gap(SPACE.sm).flex_wrap().justify_center().children(actions));
    }
    return box;
  }

  function paneHeader(t, id, title, right = []) {
    return h_flex().id(id).h(barH("sub")).flex_none().px(SPACE.md).gap(SPACE.sm)
      .items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(sz().ui).text_color(t.foreground).truncate().child(title))
      .child(gap())
      .children(right);
  }

  /**
   * Canonical sub-page header: `< Back` strictly on top-left, title left, actions right.
   */
  function subPageHeader(t, backId, title, backAction, right = [], options = {}) {
    const { backLabel = "Back", off = false, badgeNode = null } = options;
    return h_flex().id("subpage-header").flex_none().min_h(barH("sub")).items_center().flex_wrap().gap(SPACE.sm)
      .pb(SPACE.sm).border_b(1).border_color(t.border)
      .when(Boolean(backAction), el => el
        .child(button(t, backId, backLabel, backAction, { off, compact: true, secondary: true, glyph: "chevron-left" }))
        .child(divider(t)))
      .child(heading(title, t))
      .when(Boolean(badgeNode), el => el.child(badgeNode))
      .child(gap())
      .children(right);
  }

  function list(id, items, height, key, row, click, scroll, options = {}) {
    const el = v_virtual_list(id, items.length, height, i => key(items[i], i),
      ({ start, end }) => items.slice(start, end).map((item, i) => row(item, start + i)))
      .size_full().on_item_click(click);
    if (typeof el.role === "function") el.role(options.role || "list");
    if (options.label && typeof el.accessibility_label === "function") el.accessibility_label(options.label);
    if (scroll) el.track_scroll(scroll);
    return div().relative().flex_1().min_h(0).min_w(0).child(el)
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
  }

  function selectOption(self, t, id, name, values, value, change, width = 180) {
    const active = Math.max(0, values.findIndex(([key]) => key === value));
    const open = self.openMenu === id;
    const triggerHandle = id === "file-role" ? self.triggerFocus : (self.selectHandle?.(id) || self.triggerFocus);
    const toggle = (show, cx) => {
      if (!show && self.openMenu !== id) return;
      self.openMenu = show ? id : null;
      self.menuIndex = active;
      (show ? self.menuFocus : (triggerHandle || self.handle))?.focus();
      cx.notify();
    };
    const pick = (key, cx) => {
      toggle(false, cx);
      if (key !== value) change(key, cx);
    };
    const trigger = h_flex().id(id + "-trigger").tab_index(0).h(ctrlH("sm")).w(width).px(SPACE.sm).gap(SPACE.xs).items_center()
      .when(Boolean(triggerHandle), el => el.track_focus(triggerHandle))
      .border_1().border_color(open ? t.accent : t.border).rounded(RADIUS.md).bg(t.surface).cursor_pointer()
      .hover(s => s.bg(t.hover))
      .focus(s => s.border_color(open ? t.foreground : t.accent))
      .on_click((_, cx) => toggle(!open, cx))
      .on_key_down(({ key }, cx) => {
        if (key === "enter" || key === "space" || key === "down") {
          toggle(!open, cx);
          cx.stop_propagation();
        }
      })
      .child(label(values[active][1], t.foreground).text_size(sz().sm).flex_1().min_w(0))
      .child(icon("chevron-down", 13).text_color(t.muted));
    const popup = Popup.new(id + "-popup", trigger).anchor("top_right");
    if (open) {
      popup.content(
        v_flex().id(id + "-choices").role("list_box").w(Math.max(width, 160))
          .p(SPACE.xs).gap(SPACE.xxs).rounded(RADIUS.md).border_1().border_color(t.border).bg(t.popover)
          .track_focus(self.menuFocus).on_key_down(({ key }, cx) => {
            if (key === "escape") toggle(false, cx);
            else if (key === "up" || key === "down") {
              self.menuIndex = (self.menuIndex + (key === "up" ? -1 : 1) + values.length) % values.length;
              cx.notify();
            } else if (key === "enter" || key === "space") pick(values[self.menuIndex][0], cx);
            else return;
            cx.stop_propagation();
          })
          .children(values.map(([key, text], i) =>
            h_flex().id(id + "-option-" + key).h(ctrlH("sm")).px(SPACE.sm).gap(SPACE.xs)
              .items_center().rounded(RADIUS.sm).cursor_pointer().role("list_box_option").aria_selected(i === active)
              .when(i === self.menuIndex, el => el.aria_active_descendant().bg(t.selected)).hover(s => s.bg(t.hover))
              .on_click((_, cx) => pick(key, cx))
              .child(label(text, t.foreground).text_size(sz().sm).flex_1().min_w(0))
              .when(i === active, el => el.child(icon("check", 13).text_color(t.accent)))
          ))
      );
    }
    return Select.new(id).accessibility_label(name).open(open)
      .when(Boolean(triggerHandle), e => e.track_focus(triggerHandle)).content_focus_handle(self.menuFocus)
      .on_open_change(toggle).child(popup);
  }

  function sessionSend(t, id, source, agent, off, sending, submit, shortcut = false, compact = false, options = {}) {
    const status = agent?.status;
    const ready = sendable(status);
    const text = sending ? "Sending…" : status === "working" ? "Send now" : "Send to agent";
    const tip = ready
      ? (status === "working"
        ? "Interrupt active agent and send immediately: " + agentName(source)
        : text + ": " + agentName(source) + (shortcut ? " (" + sendKey(win) + ")" : ""))
      : "The original session cannot receive messages.";
    const variant = options.variant || (status === "working" ? "danger" : "primary");
    return button(t, id, text, c => submit(c, status), {
      variant,
      off: off || !ready || sending,
      tip,
      compact,
    });
  }

  return {
    sz, ctrlH, barH, icon, spinner, divider, gap, label, meta, heading, sectionLabel,
    keycap, badge, statusDot, keyActivate, toolbar, button, iconButton, confirmDangerButton, segmented,
    searchBox, stat, hint, inlineError, inlineWarning, emptyState, paneHeader, subPageHeader,
    list, selectOption, sessionSend,
  };
}
