/** The only operations an opted-in pack may send to its viewer's machine for Rex. */
export type RexWorktree = { path: string; branch: string };
export type RexCall =
  | { op: "rex.worktrees"; repo: string }
  | { op: "rex.launch"; repo: string; number: number; title: string; body: string; worktree: string; agent: "codex" | "claude" | "agy" }
  | { op: "rex.focus"; repo: string; number: number; pane?: string }
  | { op: "rex.resume"; repo: string; pane: string };
export type RexReply = RexWorktree[] | { pane: string; branch?: string } | null;
