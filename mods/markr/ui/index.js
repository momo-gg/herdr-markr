import { createPrimitives } from "./primitives.js";
import { createShell } from "./shell.js";
import { createDiffView } from "./diff.js";
import { createReviewView } from "./review.js";
import { createInboxView } from "./inbox.js";
import { createReposView } from "./repos.js";
import { createOverlays } from "./overlays.js";

export * from "./tokens.js";

export function createMarkrUI(env) {
  const ui = createPrimitives(env);
  const shell = createShell(env, ui);
  const diffView = createDiffView(env, ui);
  const reviewView = createReviewView(env, ui, shell, diffView);
  const inboxView = createInboxView(env, ui, shell, diffView);
  const reposView = createReposView(env, ui, shell);
  const overlays = createOverlays(env, ui);

  return { ui, shell, diffView, reviewView, inboxView, reposView, overlays };
}
