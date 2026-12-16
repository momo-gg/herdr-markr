// Design tokens and pure display helpers for Markr v2 (Operate mode).

export const SPACE = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
};

export const RADIUS = {
  xs: 2,
  sm: 4,
  md: 6,
  lg: 8,
};

export const BAR = {
  top: 40,
  sub: 36,
  footer: 34,
};

export const ALPHA = {
  clear: "00",
  subtle: "14",
  badge: "18",
  strong: "24",
  hover: "28",
  highlight: "38",
  border: "40",
  dangerBorder: "44",
  backdrop: "aa",
};

export const PANE = {
  filesDefault: 264,
  filesMin: 196,
  filesMax: 440,
  inspectorDefault: 328,
  inspectorMin: 260,
  inspectorMax: 520,
  inboxListDefault: 316,
  inboxListMin: 240,
  inboxListMax: 480,
  reposListDefault: 264,
  reposListMin: 200,
  reposListMax: 420,
};

export const PROSE_MAX_W = 680;
export const BRANCH_PAGE = 12;
export const EAGER_DIFF_LIMIT = 1200;
export const countField = field => ["ahead", "behind", "files", "add", "delete"].includes(field);

export const hostShortcuts = {
  toggle: { name: "Toggle Markr", section: "global", action: "mod.open:markr" },
  annotate: { name: "Annotate agent selection", section: "terminal", action: "markr.annotate" },
};

export const fileRoles = {
  source: "Source",
  tests: "Tests",
  config: "Configuration",
  docs: "Documentation",
  generated: "Generated",
};

export const iconDirs = {
  command: "terminals-bar",
  stack: "terminals-bar",
  refresh: "project-search",
  collapse: "project-search",
  expand: "project-search",
  split: "git-diff",
  unified: "git-diff",
  whole: "git-diff",
  edit: "git-diff",
  code: "quick-actions",
  filter: "quick-actions",
  trash: "quick-actions",
  pencil: "quick-actions",
  sparkles: "quick-actions",
  alert: "quick-actions",
  download: "quick-actions",
  up: "git-panel",
  down: "git-panel",
  copy: "git-panel",
  commit: "git-panel",
  open: "git-panel",
  more: "git-panel",
};

export const clean = s => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ");

export const tint = (color, opacity) =>
  typeof color === "string" && color.length >= 7 ? color.slice(0, 7) + opacity : color;

export function sizes(settingsFn) {
  const prefs = typeof settingsFn === "function" ? settingsFn() || {} : {};
  const ui = Number(prefs.ui_font_size) || 13;
  return {
    xs: Math.max(11, ui - 2),
    sm: Math.max(12, ui - 1),
    meta: Math.max(11, ui - 1),
    ui,
    title: ui + 2,
    text: Number(prefs.font_size) || 14,
    mono: prefs.font_family || "JetBrains Mono",
    sans: prefs.ui_font_family || "Inter",
  };
}

export function controlHeight(settingsFn, size = "md") {
  const { ui } = sizes(settingsFn);
  if (size === "xs") return Math.max(24, ui + 11);
  if (size === "sm") return Math.max(26, ui + 13);
  return Math.max(30, ui + 17);
}

export function barHeight(settingsFn, kind = "top") {
  if (kind === "sub") return Math.max(BAR.sub, controlHeight(settingsFn, "sm") + 10);
  if (kind === "footer") return Math.max(BAR.footer, controlHeight(settingsFn, "xs") + 10);
  return Math.max(BAR.top, controlHeight(settingsFn, "md") + 10);
}

export function savePaneWidths(self, patch) {
  self.paneWidths = { ...self.paneWidths, ...patch };
  try { localStorage.setItem("pane-widths-v2", JSON.stringify(self.paneWidths)); } catch {}
}

export function centerWidth(self) {
  const total = self.width || 1100;
  const filesW = self.filesOpen !== false ? (self.paneWidths?.files ?? PANE.filesDefault) : 0;
  const inspW = self.inspectorOpen ? (self.paneWidths?.inspector ?? PANE.inspectorDefault) : 0;
  return Math.max(320, total - filesW - inspW);
}

export const formatCount = n => Number(n || 0).toLocaleString("en-US");
export const capCount = n => (Number(n || 0) >= 1000 ? "999+" : String(Number(n || 0)));

export function toneColor(t, kind) {
  if (kind === "error") return t.ansi1;
  if (kind === "warn") return t.ansi3;
  if (kind === "ok") return t.ansi2;
  if (kind === "info") return t.ansi4;
  return t.accent;
}

export function fileStatusColor(t, status) {
  return ({ A: t.ansi2, D: t.ansi1, M: t.ansi3, R: t.ansi4, C: t.ansi4, U: t.ansi1 })[status] || t.muted;
}

export function agentStatusColor(t, status) {
  if (status === "working") return t.working || t.ansi2;
  if (status === "idle") return t.idle || t.accent;
  if (status === "blocked") return t.blocked || t.ansi1;
  if (status === "done") return t.done || t.ansi2;
  return t.muted;
}

export function agentStatusLabel(status) {
  if (status === "working") return "Working";
  if (status === "idle") return "Idle";
  if (status === "blocked") return "Blocked";
  if (status === "done") return "Done";
  return "Offline";
}

export function localDate(ms) {
  if (ms == null) return "N/A";
  const d = new Date(ms);
  const two = n => String(n).padStart(2, "0");
  return (
    d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) +
    " " + two(d.getHours()) + ":" + two(d.getMinutes())
  );
}

export function compactTime(ms) {
  if (ms == null) return "";
  const now = new Date();
  const d = new Date(ms);
  const two = n => String(n).padStart(2, "0");
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return two(d.getHours()) + ":" + two(d.getMinutes());
  return two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " + two(d.getHours()) + ":" + two(d.getMinutes());
}

export function diskSize(bytes) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  let value = bytes;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return (i ? value.toFixed(1) : value) + " " + units[i];
}

export function locationName(anchor) {
  if (!anchor) return "";
  const { label, from, to, side } = anchor;
  if (!from || !to || anchor.section || !["new", "old"].includes(side)) return label || "";
  const range = from === to ? "Line " + from : "Lines " + from + "–" + to;
  return side === "old" ? range + " (original)" : range;
}

export const agentName = a => (a?.app || a?.program?.name || "Agent") + " " + (a?.address || "");
export const sessionName = a => clean(a?.pane_name || a?.tab_name || "");
export const sessionLabel = a => [agentName(a), sessionName(a)].filter(Boolean).join(" / ");

export const sendable = status => status === "idle" || status === "working";
export const sendKey = windowFn => (typeof windowFn === "function" && windowFn()?.platform === "macos" ? "Cmd+Enter" : "Ctrl+Enter");

export function agentWarning(agent) {
  if (!agent) return "Original session unavailable";
  if (agent.status === "idle") return "";
  return agent.status === "working" ? "Sending can interrupt this task" : "Check the agent before sending";
}
