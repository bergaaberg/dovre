export function reviewsFixture() {
  const reviewEntries = [
    {
      id: "web-415",
      title: "Add pagination to search results",
      note: "northwind/web #415 · Failing",
      group: "Review requested",
      detail: "Head a81f3c2d9e04 · +142 -38",
      detailNote: "Review",
      properties: [
        { label: "Repository", value: "northwind/web", mono: true },
        { label: "Author", value: "ingrid" },
        { label: "Branch", value: "feat/search-paging", mono: true },
        { label: "Checks", value: "Failing (1 of 4)", tone: "bad" as const },
        { label: "Diff", value: "+142 -38", mono: true },
        { label: "Base", value: "main", mono: true },
      ],
      actions: [
        {
          id: "review-in-rex",
          op: "agents.review",
          label: "Review in Rex",
          question: "Open a read-only review of northwind/web #415 at a81f3c2d9e04?",
          writeKind: "agents.rex",
          version: "a81f3c2d9e04",
          tone: "accent" as const,
          fields: [
            {
              name: "agent",
              label: "Agent",
              kind: "select" as const,
              defaultValue: "claude",
              options: [
                { value: "claude", label: "Claude" },
                { value: "codex", label: "Codex" },
                { value: "agy", label: "agy" },
              ],
            },
          ],
        },
        {
          id: "recheck-ci",
          op: "reviews.recheck",
          label: "Re-run failed checks",
          question: "Request a fresh CI run on northwind/web #415?",
          writeKind: "reviews.recheck",
          version: "a81f3c2d9e04",
          tone: "warn" as const,
        },
      ],
    },
    {
      id: "api-108",
      title: "Tighten webhook retry backoff",
      note: "northwind/api #108 · Passing",
      group: "Review requested",
      detail: "Head b19e4d7a02ff · +64 -19",
      detailNote: "Review",
      properties: [
        { label: "Repository", value: "northwind/api", mono: true },
        { label: "Author", value: "mikkel" },
        { label: "Branch", value: "fix/webhook-backoff", mono: true },
        { label: "Checks", value: "Passing (5 of 5)", tone: "ok" as const },
        { label: "Diff", value: "+64 -19", mono: true },
        { label: "Base", value: "main", mono: true },
      ],
      actions: [
        {
          id: "review-in-rex",
          op: "agents.review",
          label: "Review in Rex",
          question: "Open a read-only review of northwind/api #108 at b19e4d7a02ff?",
          writeKind: "agents.rex",
          version: "b19e4d7a02ff",
          tone: "accent" as const,
          fields: [
            {
              name: "agent",
              label: "Agent",
              kind: "select" as const,
              defaultValue: "codex",
              options: [
                { value: "codex", label: "Codex" },
                { value: "claude", label: "Claude" },
                { value: "agy", label: "agy" },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "web-419",
      title: "Update mobile sheet backdrop contrast",
      note: "northwind/web #419 · Pending",
      group: "Yours",
      detail: "Head c7710a29be31 · +18 -6",
      detailNote: "Draft",
      properties: [
        { label: "Repository", value: "northwind/web", mono: true },
        { label: "Author", value: "andreas" },
        { label: "Branch", value: "ui/sheet-contrast", mono: true },
        { label: "Checks", value: "Pending", tone: "warn" as const },
        { label: "Diff", value: "+18 -6", mono: true },
        { label: "Base", value: "dovre-2.0", mono: true },
      ],
    },
  ];

  return {
    id: "reviews",
    name: "Code reviews",
    icon: "pr" as const,
    layout: "list" as const,
    shortcut: "r",
    about: "Pull requests across repositories with CI metrics and status breakdown.",
    entries: reviewEntries,
    page: {
      blocks: [
        {
          kind: "metrics" as const,
          title: "Overview",
          items: [
            { label: "Open PRs", value: "3" },
            { label: "Needs review", value: "2", tone: "accent" as const },
            { label: "Failing checks", value: "1", tone: "bad" as const, command: "packs reviews show web-415" },
            { label: "Ready to merge", value: "1", tone: "ok" as const, command: "packs reviews show api-108" },
          ],
        },
        {
          kind: "bar" as const,
          title: "Check status",
          segments: [
            { label: "Passing", value: 1, tone: "ok" as const },
            { label: "Failing", value: 1, tone: "bad" as const },
            { label: "Pending", value: 1, tone: "warn" as const },
          ],
        },
        {
          kind: "table" as const,
          title: "Pull requests",
          columns: [
            { key: "title", label: "Title", priority: "primary" as const },
            { key: "repo", label: "Repo", priority: "secondary" as const },
            { key: "author", label: "Author", priority: "secondary" as const },
            { key: "checks", label: "Checks", priority: "primary" as const },
            { key: "diff", label: "Diff", align: "right" as const, priority: "secondary" as const },
          ],
          rows: [
            {
              id: "web-415",
              command: "packs reviews show web-415",
              cells: {
                title: "Add pagination to search results",
                repo: "northwind/web",
                author: "ingrid",
                checks: "Failing",
                diff: "+142 -38",
              },
              tones: { checks: "bad" as const },
              summary: "Add pagination to search results · northwind/web · Failing",
            },
            {
              id: "api-108",
              command: "packs reviews show api-108",
              cells: {
                title: "Tighten webhook retry backoff",
                repo: "northwind/api",
                author: "mikkel",
                checks: "Passing",
                diff: "+64 -19",
              },
              tones: { checks: "ok" as const },
              summary: "Tighten webhook retry backoff · northwind/api · Passing",
            },
            {
              id: "web-419",
              command: "packs reviews show web-419",
              cells: {
                title: "Update mobile sheet backdrop contrast",
                repo: "northwind/web",
                author: "andreas",
                checks: "Pending",
                diff: "+18 -6",
              },
              tones: { checks: "warn" as const },
              summary: "Update mobile sheet backdrop contrast · northwind/web · Pending",
            },
          ],
          empty: "No pull requests waiting for review.",
        },
      ],
    },
  };
}
