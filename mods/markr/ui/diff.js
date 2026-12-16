import {
  SPACE, RADIUS, ALPHA, PROSE_MAX_W, EAGER_DIFF_LIMIT, clean, tint, toneColor,
  localDate, compactTime, locationName, agentName, sessionLabel, agentWarning,
  sendKey, sendable, centerWidth,
} from "./tokens.js";

export function createDiffView(env, ui) {
  const {
    div, h_flex, v_flex, image, Textarea, TextView, Scrollbar, v_virtual_list,
    settings, window: win, current, sameAgent, fileName,
    codeText, displayRuns, fragments, locate, markdownAnchor, pageBlocks, selectionIn,
  } = env;

  /**
   * Compact linear developer review conversation — left-aligned in reading order,
   * separated by 1px hairlines (no floating left/right chat bubbles).
   */
  function messages(self, t, n, inline = false, scope = self.scope) {
    const first = { author: "You", body: n.body, time: n.created || n.captured, edited: n.edited };
    const replies = self.repliesFor ? self.repliesFor(n, scope) : self.replies(n);
    const sz = ui.sz();
    const stack = v_flex().w_full().min_w(0).gap(0);
    const shouldScroll = inline && (replies.length > 0 || String(n.body ?? "").length > 320);
    if (shouldScroll) {
      stack.id("replies-" + n.id).h(160).flex_none().min_h(0).overflow_y_scrollbar();
      if (self.thread === n.id && self.repliesScroll) stack.track_scroll(self.repliesScroll);
    } else {
      stack.flex_none();
    }
    const items = [first, ...replies];
    return stack.children(items.map((r, idx) => {
      const mine = r.author === "You";
      const authorColor = mine ? t.accent : t.ansi2;
      return v_flex().w_full().min_w(0).flex_none()
        .py(SPACE.sm).gap(SPACE.xs)
        .when(idx > 0, el => el.border_t(1).border_color(t.border))
        .child(h_flex().items_center().gap(SPACE.sm).min_w(0)
          .child(ui.statusDot(authorColor, 6))
          .child(ui.label(clean(r.author), t.foreground).text_size(sz.sm).font_semibold().min_w(0))
          .when(Boolean(r.time), e => e.child(ui.label(localDate(r.time), t.muted).text_size(sz.xs).tooltip("Local time")))
          .when(Boolean(r.edited), e => e.child(ui.label("Edited " + compactTime(r.edited), t.muted).text_size(sz.xs).tooltip(localDate(r.edited)))))
        .child(div().min_w(0).max_w(PROSE_MAX_W).pl(SPACE.md).text_size(sz.ui).text_color(t.foreground).child(String(r.body ?? "")));
    }));
  }

  function threadActions(self, row, t, n, prefix, origin = "inline") {
    const off = Boolean(self.edit || self.updating || self.sending);
    const resolve = (cx, approved) => {
      self.change(n, { ...n, resolved: !n.resolved, approved }, cx, () => { self.thread = null; });
    };
    return row
      .when(!n.resolved, el => el.child(ui.button(t, prefix + "reply" + n.id, "Reply", cx => {
        self.editOrigin = origin;
        const draft = self.drafts.get(self.scope);
        if (draft?.replyTo === n.id) self.compose(null, cx, draft, draft.version, { origin });
        else self.compose(n.anchor, cx, { path: n.path, anchor: n.anchor, replyTo: n.id, response: n.response, source: n.source }, null, { origin });
      }, { off, compact: true, small: true, secondary: true })))
      .when(!n.resolved && Boolean(n.delivery), el => el.child(ui.button(t, prefix + "approve" + n.id, "Approve",
        cx => resolve(cx, true), { off, compact: true, small: true, tip: "Accept the change and resolve this thread locally" })))
      .child(ui.button(t, prefix + "resolve" + n.id, n.resolved ? "Reopen" : "Resolve",
        cx => resolve(cx, false), { off, compact: true, small: true }));
  }

  function composer(self, t, embedded = false) {
    const { anchor, path, replyTo } = self.edit;
    const reply = Boolean(replyTo);
    const parent = self.sessionParent();
    const fileParent = reply && !parent ? self.notes.find(n => n.id === replyTo) : null;
    const unavailable = reply && !self.notes.some(n => n.id === replyTo && !n.resolved);
    const source = !unavailable && parent && !parent.resolved && parent.source;
    const agent = source && current()?.agents.find(a => sameAgent(a, source));
    const fileReplyTarget = !unavailable && reply && !source && fileParent && self.replyTargetFor?.(fileParent);
    const missingOriginal = !unavailable && reply && !source && fileParent && !fileReplyTarget
      ? (fileParent.delivery?.target || fileParent.lastTarget || null)
      : null;
    const quote = anchor.kind === "session" ? "" : clean(anchor.quote || "");
    const extend = anchor.kind === "lines" && !self.edit.id && !reply;
    const location = clean(fileName(path)) + " · " + locationName(anchor);
    const destination = unavailable
      ? "Thread closed or removed. Copy your draft before canceling."
      : source ? agentWarning(agent) || "To " + sessionLabel(agent)
      : fileReplyTarget ? "Reply to " + agentName(fileReplyTarget) + " or save locally"
      : missingOriginal ? "Original agent (" + agentName(missingOriginal) + ") is unavailable — save locally or pick a target in Review"
      : "Saved to review";
    const shortcut = unavailable ? "" : source ? (sendable(agent?.status) ? sendKey(win) + " to send" : "") : sendKey(win) + " to save";
    const destinationTip = source && agentWarning(agent) ? agentName(source) + ": " + destination : destination;
    const empty = !self.comment.value().trim();
    const sz = ui.sz();

    // Flatten embedded composers: no rounded bordered card nested inside a rounded bordered card.
    const box = v_flex().min_w(0).min_h(0).gap(SPACE.sm);
    if (reply && embedded) {
      box.id("reply-" + replyTo).w_full().flex_none();
    } else if (reply) {
      box.id("reply-" + replyTo).w_full().flex_none().p(SPACE.sm).rounded(RADIUS.md)
        .border_1().border_color(self.typing === "comment" ? t.accent : t.border).bg(t.background);
    } else if (embedded) {
      box.p(SPACE.md).bg(t.surface);
    } else {
      box.px(SPACE.lg).py(SPACE.md).border_t(1).border_color(t.border).bg(t.surface);
    }

    return box
      .when(Boolean(self.draftChanged), el => el.child(
        ui.inlineWarning(t, "The file or comparison changed. Check the original selection before saving.")))
      .when(!reply, b => b.child(h_flex().flex_none().min_w(0).items_center().gap(SPACE.sm)
        .child(ui.label(location, t.foreground).text_size(sz.sm).font_semibold().min_w(0).tooltip(anchor.label + " / " + clean(path)))
        .when(Boolean(quote), el => el.child(ui.label(quote, t.muted).text_size(sz.xs).font_family(sz.mono).flex_1().min_w(0).tooltip(quote)))
        .when(extend, el => el.child(ui.label("Click another line to extend range", t.muted).text_size(sz.xs).flex_none()))))
      .when(!reply && anchor.kind === "session" && Boolean(anchor.quote), el => {
        const q = String(anchor.quote).trim();
        const tall = q.split("\n").length > 3 || q.length > 240;
        return el.child(div().id("quoted-reply").flex_none()
          .when(tall, boxEl => boxEl.h(120).overflow_y_scrollbar())
          .p(SPACE.sm).rounded(RADIUS.md).bg(t.background).border_1().border_color(t.border)
          .font_family(sz.mono).text_size(sz.sm).text_color(t.foreground).child(q));
      })
      .child(Textarea.new(self.comment).w_full().flex_none().text_color(t.foreground).text_size(sz.ui)
        .bg(t.background).rounded(RADIUS.md).border_1().border_color(self.typing === "comment" ? t.accent : t.border)
        .when(reply, el => el.h(60).p(SPACE.sm).accessibility_label("Write a reply"))
        .when(!reply, el => el.h(72).p(SPACE.sm).accessibility_label("Write a comment")))
      .child(h_flex().gap(SPACE.sm).flex_none().items_center().flex_wrap()
        .child(ui.label(destination, unavailable ? t.ansi1 : t.muted).text_size(sz.xs).min_w(0).tooltip(destinationTip))
        .when(Boolean(shortcut), el => el.child(ui.label(shortcut, t.muted).text_size(sz.xs).flex_none()))
        .child(ui.gap())
        .child(ui.button(t, "cancel", "Cancel", cx => self.finish(false, cx), { off: self.updating, compact: true, small: true }))
        .child(ui.button(t, "save", source || fileReplyTarget ? "Save locally" : reply ? "Reply" : "Save comment",
          cx => self.finish(true, cx), {
            variant: source || fileReplyTarget ? "secondary" : "primary",
            off: self.updating || empty || unavailable,
            compact: true,
            small: true,
            tip: source ? undefined : (reply ? "Save reply locally" : "Save comment locally") + " (" + sendKey(win) + ")",
          }))
        .when(Boolean(fileReplyTarget), el => el.child(ui.button(t, "send-file-reply",
          self.sending ? "Sending…" : fileReplyTarget.status === "working" ? "Send now" : "Send reply",
          cx => self.finish(true, cx, fileReplyTarget.status, fileReplyTarget), {
            variant: fileReplyTarget.status === "working" ? "danger" : "primary",
            off: self.updating || self.sending || empty || unavailable,
            compact: true,
            small: true,
            tip: (fileReplyTarget.status === "working" ? "Interrupt and send reply to " : "Save and send reply directly to ") + agentName(fileReplyTarget),
          })))
        .when(Boolean(source), el => el.child(ui.sessionSend(t, "submit-note", source, agent,
          self.updating || !self.comment.value().trim(), false, (cx, status) => self.submitComment(cx, status), true, true))));
  }

  /**
   * Inline thread card mounted directly beneath anchored diff lines.
   * Clean 1px hairline border on t.surface (zero thick colored left bar, zero nested card).
   */
  function inlineThreadCard(self, t, n, cardMaxW) {
    const writing = self.edit?.replyTo === n.id && self.editOrigin !== "inspector";
    const active = self.thread === n.id || writing;
    const open = writing || self.expanded.has(n.id);
    const at = self.linePosition(n.anchor);
    const position = !at && n.anchor.kind !== "file" ? "Original: " + n.anchor.label : locationName(at || n.anchor);
    const replies = self.replies(n);
    const count = 1 + replies.length;
    const status = self.threadStatus(n);
    const replied = replies.length > 0 && replies.at(-1).author !== "You" && replies.at(-1).time >= (n.updated || 0);
    const tone = status.startsWith("Addressed") || replied ? t.ansi2 : active ? t.accent : t.ansi3;
    const off = Boolean(self.edit || self.updating || self.sending);
    const sz = ui.sz();

    return div().w_full().max_w(cardMaxW).px(SPACE.md).py(SPACE.xs).flex_none()
      .font_family(sz.sans).text_size(sz.ui)
      .on_mouse_down("left", (_, cx) => cx.stop_propagation())
      .child(v_flex().id("conversation-" + n.id).w_full().min_w(0).rounded(RADIUS.md)
        .bg(t.surface).border_1().border_color(active ? t.accent : t.border)
        .child(h_flex().px(SPACE.md).py(SPACE.sm).gap(SPACE.sm).items_center().flex_wrap().min_w(0)
          .when(open, el => el.border_b(1).border_color(t.border))
          .child(ui.statusDot(tone, 7))
          .child(ui.button(t, "expand-" + n.id, position, () => {
            if (open) self.expanded.delete(n.id);
            else { self.thread = n.id; self.expanded.add(n.id); }
          }, {
            off: writing, compact: true, small: true, active: open,
            glyph: open ? "chevron-down" : "chevron-right",
            tip: (open ? "Collapse thread: " : "Expand thread: ") + position,
          }))
          .child(ui.badge(status, tone, tint(tone, "18")))
          .when(count > 1, el => el.child(ui.meta(count + " msgs", t).flex_none()))
          .when(!open, el => el.child(ui.label(clean(n.body), t.muted).flex_1().min_w(0).text_size(sz.sm).tooltip(clean(n.body))))
          .when(open, el => el.child(ui.gap()))
          .when(Boolean(n.updated || n.created), el => el.child(
            ui.label(compactTime(n.updated || n.created), t.muted).text_size(sz.xs).flex_none().tooltip(localDate(n.updated || n.created))))
          .when(!writing && active, el => el.child(ui.iconButton(t, "hide-thread", "x", "Collapse thread", () => {
            self.thread = null;
            self.expanded.delete(n.id);
          }))))
        .when(open, el => el
          .child(div().px(SPACE.md).py(SPACE.xs).child(messages(self, t, n, true)))
          .child(div().px(SPACE.md).py(SPACE.sm).border_t(1).border_color(t.border)
            .child(writing ? composer(self, t, true) :
              threadActions(self, h_flex().flex_none().items_center().flex_wrap().gap(SPACE.xs), t, n, "in-", "inline")
                .child(ui.button(t, "in-edit" + n.id, "Edit", cx => self.compose(n.anchor, cx, n), { off, compact: true, small: true }))
                .child(ui.gap())
                .child(ui.confirmDangerButton(t, "in-remove" + n.id, "Delete", self.deleting === n.id, cx => {
                  if (self.deleting === n.id) { self.change(n, null, cx); self.deleting = null; }
                  else self.deleting = n.id;
                }, { off }))))));
  }

  /**
   * Fallback docked thread bar (used when a thread is on a Markdown selection or > EAGER_DIFF_LIMIT file).
   */
  function threadView(self, t, n) {
    const open = self.expanded.has(n.id);
    const writing = self.edit?.replyTo === n.id;
    const at = self.linePosition(n.anchor) || (self.preview?.text && locate(self.preview.text, n.anchor));
    const position = !at && n.anchor.kind !== "file" ? "Original: " + n.anchor.label : locationName(at || n.anchor);
    const count = 1 + self.replies(n).length;
    const status = self.threadStatus(n);
    const tone = n.resolved ? t.muted : status.startsWith("Addressed") ? t.ansi2 : t.ansi3;
    const preview = clean(open ? n.anchor.quote || n.path : n.body);
    return v_flex().id("conversation-" + n.id).px(SPACE.md).py(SPACE.sm).min_w(0).min_h(0).gap(SPACE.sm)
      .when(open, el => el.max_h_1_2())
      .border_t(1).border_color(t.border).bg(t.surface)
      .child(h_flex().gap(SPACE.sm).items_center().flex_none().min_w(0)
        .child(ui.button(t, "expand-" + n.id, position + " · " + count + (count === 1 ? " msg" : " msgs"), () => {
          if (open) self.expanded.delete(n.id); else self.expanded.add(n.id);
        }, { off: writing, compact: true, small: true, active: open, glyph: open ? "chevron-down" : "chevron-right" }))
        .child(ui.meta(preview, t).flex_1().min_w(0).tooltip(preview))
        .child(ui.badge(status, tone, tint(tone, "18")))
        .when(!writing, el => el.child(ui.iconButton(t, "hide-thread", "x", "Close thread", () => { self.thread = null; }))))
      .when(open, el => el
        .child(messages(self, t, n, true))
        .child(writing ? composer(self, t, true) : threadActions(self, h_flex().flex_none().items_center().flex_wrap().gap(SPACE.xs), t, n, "in-", "inline")));
  }

  /**
   * Calm, high-contrast Split / Unified Diff Canvas with cross-render token memoization.
   */
  function diff(self, t, notes) {
    self.inlineThreads = new Set();
    self.inlineEdit = false;
    if (!self.rows.length) {
      if (self.preview?.error) {
        return div().p(SPACE.lg).child(ui.inlineError(t, self.preview.error));
      }
      const renamed = self.file.status === "R" ? "Renamed from " + clean(self.file.old) + ". " : "";
      const filtered = self.filter.whitespace && !self.tree.checkpoint && !self.tree.patch && !self.file.untracked;
      return ui.emptyState(t, {
        glyph: "code",
        title: "No text changes to display",
        description: renamed + (filtered ? "Whitespace changes are hidden. Turn off Ignore whitespace in Options to show them." : "This file has no textual diff in the selected scope."),
        actions: filtered
          ? [ui.button(t, "show-whitespace-empty", "Show whitespace changes", cx => {
              self.fileOptions({ whitespace: false });
              self.open(self.file, cx, false);
            }, { secondary: true, compact: true })]
          : [],
      });
    }

    const sz = ui.sz();
    const rows = self.rows;
    const size = sz.text;
    const width = Math.min(48000, 150 + self.columns * size * 0.65);
    const { view, partners, wraps, compact, numberWidth } = self.layoutRows();
    const { split, syntax, words } = self.filter;
    const eager = view.length <= EAGER_DIFF_LIMIT;
    const hoverCueEnabled = eager && view.length <= 250;
    const height = Math.max(24, Math.ceil(size * 1.65));
    const gutter = sz.xs;

    const half = () => h_flex().flex_1().flex_basis(0).min_w(0).h_full().overflow_hidden().items_center();
    const seam = () => div().w(1).h_full().flex_none().bg(t.border);
    const findingIds = new Set((self.findings?.items || []).map(f => f.id));
    const active = notes.filter(n => !n.resolved).map(n => ({ n, a: self.linePosition(n.anchor) })).filter(m => m.a);
    const marks = [...active.map(m => m.a), self.edit?.anchor].filter(a => a?.from);
    const editAnchor = self.edit && !self.edit.replyTo && self.edit.anchor?.kind === "lines" ? self.edit.anchor : null;
    const threadsAfter = new Map();
    let editAfter = -1;

    if (eager) {
      const anchorViewIndex = a => {
        let best = -1;
        for (let vi = 0; vi < view.length; vi++) {
          const p = view[vi];
          const candidates = split ? [a.side === "old" ? p.left : p.right] : [p.left];
          for (const idx of candidates) {
            if (idx == null) continue;
            const r = rows[idx];
            if (!r || r.section !== a.section) continue;
            const ln = a.side === "old" ? r.old : r.next;
            if (ln != null && ln === a.to) best = vi;
          }
        }
        return best;
      };
      for (const { n, a } of active) {
        if (findingIds.has(n.id)) continue;
        const vi = anchorViewIndex(a);
        if (vi >= 0) {
          if (!threadsAfter.has(vi)) threadsAfter.set(vi, []);
          threadsAfter.get(vi).push(n);
          self.inlineThreads.add(n.id);
        }
      }
      if (editAnchor) {
        const vi = anchorViewIndex(editAnchor);
        if (vi >= 0) { editAfter = vi; self.inlineEdit = true; }
      }
    }

    // Memoize syntax + word-diff tokenization across renders so mouse hover is O(1).
    const cacheKey = `${Boolean(syntax)}:${Boolean(words)}`;
    if (!self.tokenCache || self.tokenCache.rows !== rows || self.tokenCache.key !== cacheKey) {
      self.tokenCache = { rows, key: cacheKey, map: new Map() };
    }
    const styled = self.tokenCache.map;

    const cardMaxW = Math.max(280, Math.min(760, centerWidth(self) - 32));

    const row = (index, right, part) => {
      if (index == null) return half().px(compact ? SPACE.xxs : SPACE.sm).bg(t.chrome);
      const r = rows[index];
      const color = r.kind === "+" ? t.ansi2 : r.kind === "-" ? t.ansi1 : r.kind === "@" ? t.ansi4 : null;
      const sideKey = split ? (right ? "new" : "old") : "unified";
      const matchAnchor = a => {
        if (!a?.from) return false;
        if (split && a.side !== (right ? "new" : "old")) return false;
        const line = a.side === "old" ? r.old : r.next;
        return r.section === a.section && line != null && a.from <= line && line <= a.to;
      };
      const inEdit = Boolean(editAnchor && matchAnchor(editAnchor));
      const marked = marks.some(matchAnchor);
      const flashed = self.flashRow?.index === index;
      const hovered = hoverCueEnabled && !part && r.kind !== "@" && self.hoverRow?.index === index && self.hoverRow?.side === sideKey;
      const lineNum = n => div().min_w(numberWidth || gutter * 3).flex_none().text_right()
        .text_size(gutter).text_color(t.muted).child(n && !part ? String(n) : "");

      let tokens = styled.get(index);
      if (!tokens) {
        const text = codeText(r.text), partner = partners.get(index);
        tokens = r.kind === "@" || (!syntax && !words)
          ? [{ text }]
          : fragments(text, words && partner != null ? codeText(rows[partner].text) : null, syntax);
        styled.set(index, tokens);
      }

      const gutterSlot = h_flex().w(16).h_full().flex_none().items_center().justify_center()
        .when(!part && marked, e => e.tooltip(inEdit ? "Selected for new comment" : "Open comment on this line")
          .child(ui.statusDot(inEdit ? t.accent : toneColor(t, "warn"), 6)))
        .when(!part && !marked && hovered, e => e.tooltip("Click to add line comment")
          .child(div().size(15).rounded(RADIUS.sm).bg(tint(t.accent, ALPHA.strong))
            .flex().items_center().justify_center().text_color(t.accent).child(ui.icon("plus", 11))));

      const cell = split ? half() : h_flex().h(height).w_full().overflow_hidden().items_center();
      return cell.gap(compact ? SPACE.xxs : split ? SPACE.xs : SPACE.sm).px(compact ? SPACE.xs : SPACE.sm).cursor_pointer()
        .when(Boolean(color) && r.kind !== "@", el => el.bg(tint(color, ALPHA.subtle)))
        .when(r.kind === "@", el => el.bg(t.raised))
        .when(marked && !inEdit, el => el.bg(tint(toneColor(t, "warn"), ALPHA.badge)))
        .when(inEdit, el => el.bg(tint(t.accent, ALPHA.strong)).border_l(1).border_color(t.accent))
        .when(self.cursor === index && !inEdit && !flashed, el => el.bg(t.selected))
        .when(flashed && !inEdit, el => el.bg(tint(t.accent, ALPHA.hover)).border_l(1).border_color(t.accent))
        .hover(s => s.bg(t.hover))
        .when(hoverCueEnabled && !part && r.kind !== "@", el => el.on_hover((on, cx) => {
          const next = on ? { index, side: sideKey } : (self.hoverRow?.index === index && self.hoverRow?.side === sideKey ? null : self.hoverRow);
          if (next?.index !== self.hoverRow?.index || next?.side !== self.hoverRow?.side) { self.hoverRow = next; cx.notify(); }
        }))
        .child(gutterSlot)
        .when(!split || !right, e => e.child(lineNum(r.old)))
        .when(!split || right, e => e.child(lineNum(r.next)))
        .child(div().w(12).flex_none().text_color(color || t.muted).child(part || r.kind === "@" ? "" : r.kind === "-" ? "−" : r.kind))
        .child(h_flex().flex_none().gap(0).items_center().children(displayRuns(tokens, wraps.get(index), part).map(span =>
          div().flex_none().whitespace_nowrap()
            .when(r.kind === "@", el => el.text_size(sz.sm))
            .text_color(r.kind === "@" ? t.muted : t[span.color] || t.foreground)
            .when(Boolean(span.changed), el => el.bg(tint(color, ALPHA.highlight)).border_b(1).border_color(tint(color, ALPHA.border)).rounded(RADIUS.xs))
            .child(span.text))));
    };

    const pairView = (pair, vi) => {
      let el;
      if (pair.gap) {
        el = h_flex().role("button").tab_index(0).accessibility_label("Show " + pair.gap + " unchanged lines")
          .h(height).px(SPACE.md).gap(SPACE.sm).items_center().bg(t.raised)
          .border_1().border_color(tint(t.foreground, ALPHA.clear))
          .text_color(t.muted).text_size(sz.xs).cursor_pointer().hover(s => s.text_color(t.foreground))
          .focus(s => s.border_color(t.accent))
          .on_key_down(ui.keyActivate(cx => {
            if (!self.loading && self.rows === rows && self.layoutCache?.view === view && view[vi])
              self.diffClick(view[vi], false, cx, active);
          }))
          .child(ui.icon("expand", 12).text_color(t.muted))
          .child("Show " + pair.gap + " unchanged lines");
      } else if (!split) {
        el = row(pair.left, false, 0);
      } else if (rows[pair.left]?.kind === "@") {
        const headingText = rows[pair.left].text;
        el = h_flex().w_full().h(height).px(SPACE.md).items_center().bg(t.raised)
          .child(ui.label(headingText, t.muted).text_size(sz.xs).tooltip(headingText));
      } else {
        el = h_flex().h(height).w_full()
          .child(row(pair.left, false, pair.part))
          .child(seam())
          .child(row(pair.right, true, pair.part));
      }
      if (!eager) return el;
      return div().id("diff-row-" + vi).w_full().flex_none()
        .on_mouse_down("left", e => { self.rightSide = split && e.local_position.x >= e.bounds.width / 2; })
        .on_click((_, cx) => {
          if (!self.loading && self.rows === rows && self.layoutCache?.view === view && view[vi])
            self.diffClick(view[vi], split && self.rightSide, cx, active);
        })
        .child(el);
    };

    let area;
    if (eager) {
      const items = [];
      const eagerRowMap = new Array(view.length);
      for (let vi = 0; vi < view.length; vi++) {
        eagerRowMap[vi] = items.length;
        items.push(pairView(view[vi], vi));
        const attached = threadsAfter.get(vi);
        if (attached) for (const n of attached) items.push(inlineThreadCard(self, t, n, cardMaxW));
        if (editAfter === vi) {
          items.push(div().w_full().max_w(cardMaxW).px(SPACE.md).py(SPACE.xs).flex_none()
            .font_family(sz.sans).text_size(sz.ui)
            .on_mouse_down("left", (_, cx) => cx.stop_propagation())
            .child(div().rounded(RADIUS.md).overflow_hidden().border_1().border_color(t.accent).bg(t.surface)
              .child(composer(self, t, true))));
        }
      }
      self.eagerRowMap = eagerRowMap;
      area = v_flex().id("code-area").w_full().min_w(split ? 0 : width).h_full()
        .overflow_y_scrollbar().when(Boolean(self.diffScroll), el => el.track_scroll(self.diffScroll))
        .children(items);
    } else {
      self.eagerRowMap = null;
      const vlist = v_virtual_list("code", view.length, height, i => String(i), ({ start, end }) =>
        view.slice(start, end).map((p, idx) => pairView(p, start + idx))
      ).track_scroll(self.scroll).size_full().on_item_click((i, cx) => {
        if (!self.loading && self.rows === rows && self.layoutCache?.view === view && view[+i])
          self.diffClick(view[+i], split && self.rightSide, cx, active);
      });
      if (typeof vlist.role === "function") vlist.role("list");
      area = div().id("code-area").w_full().min_w(split ? 0 : width).h_full()
        .on_mouse_down("left", e => { self.rightSide = split && e.local_position.x >= e.bounds.width / 2; })
        .child(vlist);
    }

    const largeDiffBanner = !eager
      ? h_flex().id("large-diff-notice").role("status").flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center().flex_wrap()
          .bg(t.surface).border_b(1).border_color(t.border)
          .child(ui.label("Large diff (" + view.length + " rows) · virtualized · click any line + C to comment" + (active.length ? " · " + active.length + " thread(s) in Inspector" : ""), t.muted).text_size(sz.xs).flex_1().min_w(0))
          .when(active.length > 0 && !self.inspectorOpen, e => e.child(
            ui.button(t, "open-large-threads", "Show threads", () => { self.inspectorOpen = true; self.inspectorTab = "threads"; }, { compact: true, small: true, secondary: true })))
      : null;

    // Interactive Diff Minimap Rail: pure GPUI change-density & comment-pin scrollbar rail (memoized O(N) once per diff).
    const minimapRail = (() => {
      if (view.length < 12 || centerWidth(self) < 420) return null;
      const commentSig = active.map(m => m.n.id + ":" + m.a.from + "-" + m.a.to).join(",");
      let buckets;
      if (self.minimapCache && self.minimapCache.view === view && self.minimapCache.commentSig === commentSig) {
        buckets = self.minimapCache.buckets;
      } else {
        const count = Math.min(view.length, 64);
        const commentRows = new Set();
        for (const { a } of active) {
          for (let ri = 0; ri < rows.length; ri++) {
            const r = rows[ri];
            if (!r || r.section !== a.section) continue;
            const ln = a.side === "old" ? r.old : r.next;
            if (ln != null && a.from <= ln && ln <= a.to) commentRows.add(ri);
          }
        }
        buckets = [];
        for (let b = 0; b < count; b++) {
          const from = Math.floor((b * view.length) / count);
          const to = Math.max(from + 1, Math.floor(((b + 1) * view.length) / count));
          let adds = 0, dels = 0, comments = 0, firstRow = -1, preferredRow = -1, lineStart = null, lineEnd = null;
          for (let vi = from; vi < to; vi++) {
            const p = view[vi];
            for (const ri of [p.left, p.right]) {
              if (ri == null) continue;
              const r = rows[ri];
              if (!r) continue;
              if (firstRow < 0 && r.kind !== "@") firstRow = ri;
              const ln = r.next ?? r.old;
              if (ln != null) {
                if (lineStart == null || ln < lineStart) lineStart = ln;
                if (lineEnd == null || ln > lineEnd) lineEnd = ln;
              }
              if (commentRows.has(ri)) { comments++; if (preferredRow < 0) preferredRow = ri; }
              if (r.kind === "+") { adds++; if (preferredRow < 0) preferredRow = ri; }
              else if (r.kind === "-") { dels++; if (preferredRow < 0) preferredRow = ri; }
            }
          }
          buckets.push({
            from, to, adds, dels, comments,
            targetRow: preferredRow >= 0 ? preferredRow : firstRow,
            lineStart, lineEnd,
          });
        }
        self.minimapCache = { view, commentSig, buckets };
      }
      const cursorVi = self.cursor >= 0 ? (self.layoutCache?.positions?.get(self.cursor) ?? -1) : -1;
      const firstChangeIdx = cursorVi < 0 ? buckets.findIndex(b => b.comments > 0 || b.adds > 0 || b.dels > 0) : -1;
      return v_flex().id("diff-minimap").role("navigation").accessibility_label("Diff change minimap")
        .w(SPACE.lg).h_full().flex_none().py(SPACE.xs).gap(1).bg(t.chrome).border_l(1).border_color(t.border)
        .children(buckets.map((b, idx) => {
          const hasCursor = cursorVi >= b.from && cursorVi < b.to;
          const isInitialCue = !hasCursor && idx === firstChangeIdx;
          const rangeLabel = b.lineStart != null
            ? (b.lineEnd && b.lineEnd !== b.lineStart ? "Lines " + b.lineStart + "–" + b.lineEnd : "Line " + b.lineStart)
            : "Section " + (idx + 1);
          const statParts = [];
          if (b.adds) statParts.push("+" + b.adds);
          if (b.dels) statParts.push("−" + b.dels);
          if (b.comments) statParts.push(b.comments + (b.comments === 1 ? " comment" : " comments"));
          const tip = "Jump to " + rangeLabel + (statParts.length ? " · " + statParts.join(" ") : "");
          const bar = hasCursor
            ? div().w_full().h_full().mx(1).rounded(RADIUS.xs).bg(t.accent)
            : b.comments > 0
              ? div().w_full().h_full().mx(SPACE.xxs).rounded(RADIUS.xs).bg(toneColor(t, "warn"))
              : b.adds > 0 && b.dels > 0
                ? h_flex().w_full().h_full().px(SPACE.xxs).gap(1)
                    .child(div().flex_1().h_full().rounded(RADIUS.xs).bg(toneColor(t, "error")))
                    .child(div().flex_1().h_full().rounded(RADIUS.xs).bg(toneColor(t, "ok")))
                : b.adds > 0
                  ? div().w_full().h_full().mx(SPACE.xxs).rounded(RADIUS.xs).bg(toneColor(t, "ok"))
                  : b.dels > 0
                    ? div().w_full().h_full().mx(SPACE.xxs).rounded(RADIUS.xs).bg(toneColor(t, "error"))
                    : null;
          return h_flex().id("mm-" + idx).flex_1().w_full().min_h(3).items_center().justify_center()
            .when(isInitialCue, el => el.border_l(1).border_color(tint(t.accent, ALPHA.border)))
            .when(b.targetRow >= 0, el => el.role("button").accessibility_label(tip).cursor_pointer().hover(s => s.bg(t.hover))
              .tooltip(tip)
              .on_mouse_down("left", (_, cx) => cx.stop_propagation())
              .on_click((_, cx) => self.jumpToMinimap?.(b.targetRow, cx, rangeLabel)))
            .when(Boolean(bar), el => el.child(bar));
        }));
    })();

    const hunkHudPill = self.hunkHud?.text
      ? h_flex().id("hunk-hud").role("status").absolute().right(minimapRail ? SPACE.xl : SPACE.md).bottom(SPACE.md)
          .px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center()
          .rounded(RADIUS.md).bg(t.popover).border_1().border_color(t.accent).shadow_md()
          .child(ui.statusDot(t.accent, 6))
          .child(ui.label(self.hunkHud.text, t.foreground).font_family(sz.mono).text_size(sz.xs).font_medium())
      : null;

    const codeViewport = div().relative().flex_1().min_h(0).min_w(0).bg(t.background)
      .font_family(sz.mono).text_size(size)
      .child(split ? area : div().id("code-x").size_full().overflow_x_scrollbar().child(area))
      .when(!eager, el => el.child(Scrollbar.vertical("code").viewport_from_layout().absolute().inset_0()))
      .when(Boolean(hunkHudPill), el => el.child(hunkHudPill));

    const body = minimapRail
      ? h_flex().flex_1().min_h(0).min_w(0).child(codeViewport).child(minimapRail)
      : codeViewport;

    if (!split) {
      return largeDiffBanner
        ? v_flex().size_full().min_w(0).min_h(0).child(largeDiffBanner).child(body)
        : body;
    }
    return v_flex().id("split-diff").size_full().min_w(0).min_h(0)
      .when(Boolean(largeDiffBanner), e => e.child(largeDiffBanner))
      .on_size_change(({ width: w }, cx) => {
        const room = (w / (settings().zoom || 1) - 1) / 2;
        if (room === self.diffRoom || room <= 0 || self.rows !== rows || !self.filter.split) return;
        const top = view[Math.floor((eager ? 0 : self.scroll.offset().y) / height)];
        self.diffRoom = room;
        const layout = self.layoutRows();
        if (view === layout.view) return;
        const target = top?.left ?? top?.right;
        if (!eager && target != null) self.scroll.scroll_to_item(layout.positions.get(target) ?? 0, "top");
        cx.notify();
      })
      .child(h_flex().w_full().min_h(ui.ctrlH("xs")).flex_none().bg(t.chrome).border_b(1).border_color(t.border)
        .child(half().px(SPACE.md).child(ui.label("Original", t.muted).text_size(sz.xs).font_medium()))
        .child(seam())
        .child(half().px(SPACE.md).child(ui.label("Changed", t.muted).text_size(sz.xs).font_medium())))
      .child(body);
  }

  function document(self, t, notes) {
    const data = self.preview, text = data.text;
    if (!text) {
      return ui.emptyState(t, {
        glyph: "file-text",
        title: "Document is empty",
        description: "This Markdown file has no content to preview yet.",
      });
    }
    const sz = ui.sz();
    const inset = self.width < 780 ? SPACE.lg : SPACE.xl;
    const measure = Math.min(720, sz.text * 52);
    if (!self.page) self.page = pageBlocks(text, data.figures);
    const marks = notes.filter(n => !n.resolved).map(n => ({ id: n.id, anchor: locate(text, n.anchor) })).filter(m => m.anchor);
    const currentSel = self.selection || self.edit?.anchor;
    if (self.hit?.start != null && self.hit.index == null) marks.push({ anchor: self.hit });
    if (currentSel?.kind === "selection") marks.push({ anchor: currentSel });

    const blockView = block => {
      const { start, end } = block;
      const here = marks.filter(m => m.anchor.start < end && m.anchor.end > start);
      if (block.asset) {
        const w = Math.min(self.docWidth || 500, measure, block.width, block.width * 450 / block.height);
        return v_flex().flex_none().items_center().gap(SPACE.sm).p(SPACE.md)
          .rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border)
          .child(image(block.asset).accessibility_label("Rendered diagram").w(w).h(w * block.height / block.width))
          .child(ui.button(t, "figure-" + start, "Comment on diagram", cx =>
            self.compose(markdownAnchor(text, { range: { start, end } }), cx), { off: Boolean(self.edit), compact: true, secondary: true }));
      }
      const raw = block.text || text.slice(start, end).replace(/!\[/g, " [");
      const page = TextView.markdown("plan-" + self.ticket + "-" + start, raw).raw_html(false)
        .selectable(true).scrollable(false)
        .on_link_click((url, cx) => {
          if (typeof url === "string" && /^https?:\/\//i.test(url)) cx?.open_url?.(url);
        })
        .on_selection_change((s, cx) => {
          if (self.preview !== data || self.loading || self.edit || !s?.text) return;
          self.selection = selectionIn(text, block, s, data.deleted);
          self.thread = null;
          self.error = self.selection ? null : "Cannot locate this selection. Select a longer passage.";
          cx.notify();
        });
      for (const { id, anchor } of here) {
        page.highlight_range(Math.max(0, anchor.start - start), Math.min(end, anchor.end) - start,
          id ? tint(t.ansi3, "38") : t.selection);
      }
      return v_flex().w_full().min_w(0).flex_none()
        .when(Boolean(block.error), el => el.child(ui.inlineWarning(t, block.error)))
        .child(page);
    };

    const content = v_flex().id("document-" + (self.documentId ?? self.ticket)).flex_1().min_w(0).min_h(0)
      .bg(t.background).overflow_y_scrollbar().track_scroll(self.docScroll).gap(SPACE.lg).items_center()
      .px(inset).py(inset).text_size(sz.text)
      .on_size_change(({ width: w }, cx) => {
        const usable = Math.floor(w / (settings().zoom || 1)) - 2 * inset;
        if (usable > 0 && usable !== self.docWidth) { self.docWidth = usable; cx.notify(); }
      });

    for (const b of self.page) {
      const section = v_flex().w_full().max_w(measure).min_w(0).gap(SPACE.sm).flex_none().child(blockView(b));
      for (const mark of marks) {
        if (!mark.id || mark.anchor.end <= b.start || mark.anchor.end > b.end) continue;
        const note = notes.find(n => n.id === mark.id);
        section.child(h_flex().items_center().gap(SPACE.sm).rounded(RADIUS.md)
          .border_1().border_color(t.border).bg(t.surface).px(SPACE.sm).py(SPACE.xs)
          .child(ui.statusDot(t.ansi3, 6))
          .child(ui.button(t, "jump-" + note.id, locationName(mark.anchor), () => {
            if (self.thread === note.id) self.thread = null;
            else { self.openThread(note.id); self.inspectorOpen = true; self.inspectorTab = "threads"; }
          }, { glyph: self.thread === note.id ? "chevron-down" : "chevron-right", off: Boolean(self.edit), compact: true, small: true, tip: "Show thread in Inspector" }))
          .child(ui.label(clean(note.body), t.muted).flex_1().min_w(0).text_size(sz.sm)));
      }
      content.child(section);
    }
    return content;
  }

  function imageView(self, t) {
    const data = self.images;
    if (data.error) return div().p(SPACE.lg).child(ui.inlineError(t, data.error));
    if (data.loading) {
      return ui.emptyState(t, { glyph: "spinner", spinning: true, title: "Reading images…", description: "Loading before and after image revisions." });
    }
    const width = Math.max(120, Math.min(680, (centerWidth(self) - 64) / 2));
    return h_flex().flex_1().min_h(0).id("image-pair").overflow_y_scrollbar().p(SPACE.lg).gap(SPACE.lg).bg(t.background)
      .children(["before", "after"].map(key => {
        const src = data[key];
        const w = src?.asset && Math.min(width, src.width);
        return v_flex().flex_1().min_w(0).items_center().gap(SPACE.sm).p(SPACE.md)
          .rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border)
          .child(ui.meta((key === "before" ? "Before" : "After") + (w ? " · " + src.width + "×" + src.height : ""), t).min_w(0))
          .child(w ? image(src.asset).accessibility_label((key === "before" ? "Before" : "After") + " image revision").w(w).h(w * src.height / src.width) : ui.meta(src?.error || "No image in this revision", t));
      }));
  }

  function findBar(self, t) {
    const noHits = !self.hits.length;
    return h_flex().id("find-bar").px(SPACE.md).py(SPACE.xs).flex_none().gap(SPACE.xs).items_center().flex_wrap()
      .bg(t.surface).border_b(1).border_color(t.border)
      .child(ui.searchBox(t, "find-input-box", self.find, "Find in file", {
        value: self.find.value(),
        onClear: cx => { self.find.set_value(""); self.findNext(cx, 0); },
      }))
      .child(ui.meta(self.hits.length
        ? (self.hitAt + 1) + " / " + self.hits.length + (self.hits.length === 2000 ? "+" : "")
        : self.find.value() ? "No matches" : "", t).px(SPACE.xs))
      .child(ui.button(t, "find-prev", "Prev", cx => self.findNext(cx, -1), { compact: true, small: true, secondary: true, off: noHits, tip: "Previous match (Shift+Enter)" }))
      .child(ui.button(t, "find-next", "Next", cx => self.findNext(cx, 1), { compact: true, small: true, secondary: true, off: noHits, tip: "Next match (Enter)" }))
      .child(ui.iconButton(t, "find-close", "x", "Close find (Esc)", cx => self.dismiss(cx)));
  }

  return { messages, threadActions, composer, threadView, diff, document, imageView, findBar };
}
