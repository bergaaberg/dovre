/** The Setup page: what a Dovre on one's own machine still lacks when it has no repos to follow. */
import type { Pack } from "./pack.ts";
import { createPackUi } from "./pack-ui.ts";

export type SetupState = {
  owners: string;
  forgeHost: string;
  /** Whether there's a token for the code host. Never the token. */
  signedIn: boolean;
  codeDir: string;
  codeDirExists: boolean;
  /** When Dovre started. */
  since: number;
};

export function setupPack(s: SetupState): Pack {
  const ui = createPackUi("setup");
  const owners = s.owners.trim();
  const next = !owners
    ? "Say whose repos to follow (owners)."
    : !s.codeDirExists
      ? "Point to the folder with your checkouts (codeDir)."
      : `Clone a repo of ${owners} there, or name the repos to follow (repos).`;
  return {
    id: "setup",
    name: "Setup",
    icon: "gear",
    about: "What this Dovre needs before it can follow your repos.",
    summary: "No repos to follow yet",
    entries: [],
    page: {
      blocks: ui.blocks([
        ui.facts("To do", [
          { label: "Next", value: { text: next, tone: "warn" } },
          { label: "Then", value: "Start Dovre again. It looks for repos when it starts." },
        ]),
        ui.facts("What it has", [
          { label: "Owners", value: owners || { text: "Not set", tone: "warn" } },
          { label: "Code folder", value: s.codeDirExists ? s.codeDir : { text: s.codeDir ? `${s.codeDir} (not there)` : "Not set", tone: "warn" } },
          { label: "Code host", value: s.forgeHost },
          { label: "Token for it", value: s.signedIn ? "Set" : "Not set, so no pull requests, issues or deploys (forgeToken)" },
        ]),
      ]),
    },
    contributions: {
      packId: "setup",
      packName: "Setup",
      attention: [{ id: "repos", kind: "pending_decision", title: "Dovre has no repos to follow yet", timestamp: s.since, command: "packs setup" }],
    },
  };
}
