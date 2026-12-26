# Canary Independent GitHub Provider (`src/canary/github.ts`)

Read-only adapter that loads issues, pull requests, requested reviews, and CI check rollups across one or more authorized repositories **without** requiring a Rex session.

## Adapter boundary

- **Caller supplies credentials:** accepts an existing `Pick<Ghe, "rest">` instance (from `src/sources/ghe.ts`). No token reading, no credential fallback to another viewer, and zero network calls in demo or Worker smoke tests.
- **Repository allowlist:** every configured repo and every verification call is checked against `REPO_OWNERS` via `owns()` (`src/owners.ts`). Unauthorized repositories fail closed.
- **Read-only only:** exposes `readRepo()`, `readAll()`, `verifyIssue()`, and `verifyPull()`. Performs zero GitHub writes and never publishes reviews.
- **Graceful failure states:** classifies each repo independently into `"ok" | "empty" | "inaccessible" | "rate_limited" | "error"` with `truncated: true` when results hit `perPage` (capped `1..50`). Check-run failures fall back to `"none"` without dropping the PR list.

## Multi-repo (2C) projection

- `toCanaryPacks(snapshot)` outputs composable `issues` and `prs` `CanaryPack` definitions (`#639` `metrics`, `bar`, `table`, and `properties` blocks).
- Record IDs stay plain numbers for single-repo workspaces and become `<repo>-<number>` across multiple repositories.
- `reviewRequested` matches `viewerLogin` case-insensitively when supplied (otherwise `false`).

## Revision-aware launch verification

- `verifyIssue(repo, number)` rejects closed items and pull requests returned on `/issues`.
- `verifyPull(repo, number, expectedHeadSha)` re-reads the PR and rejects closed PRs, mismatched base repos, or changed head SHAs (`reason: "head_changed"` with `currentHeadSha`).
- `reviewPromptFor(pull)` generates a deterministic read-only review instruction pinned to `repo`, `#number`, and the exact `headSha`.

## Hand-off to `#640` and `#648`

- **`#640` (Snapshot store):** wrap `provider.readAll()` as a `SnapshotSource<GitHubSnapshot>` so GitHub refreshes independently of local Git and Rex.
- **`#648` (Work items & review flow):** wire `toCanaryPacks()` into the workspace and pass `verifyIssue` / `verifyPull` + `reviewPromptFor()` into the confirmed launch path.
