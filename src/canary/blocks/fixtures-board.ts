export function boardFixture() {
  const boardEntries = [
    {
      id: "T-201",
      title: "Fix pagination focus reset",
      note: "northwind/web · Today",
      group: "To do",
      detail: "Return focus to the results heading when changing page.",
      properties: [
        { label: "Status", value: "To do", tone: "neutral" as const },
        { label: "Repo", value: "northwind/web", mono: true },
        { label: "Priority", value: "High", tone: "warn" as const },
        { label: "Due", value: "Today" },
        { label: "Related review", value: "northwind/web #415", command: "packs reviews show web-415" },
      ],
      blocks: [
        {
          kind: "properties" as const,
          title: "Checklist",
          fields: [
            { label: "Repro added", value: "Yes", tone: "ok" as const },
            { label: "Fix verified", value: "Pending", tone: "warn" as const },
          ],
        },
      ],
      actions: [
        {
          id: "start-task",
          op: "board.start",
          label: "Start agent",
          question: "Start an interactive agent on T-201 in northwind/web?",
          writeKind: "agents.rex",
          version: "v1",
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
              ],
            },
            {
              name: "branch",
              label: "Branch note",
              kind: "text" as const,
              placeholder: "Optional branch hint",
            },
          ],
        },
        {
          id: "mark-done",
          op: "board.done",
          label: "Mark done",
          question: "Mark T-201 as done?",
          writeKind: "board.update",
          version: "v1",
          tone: "ok" as const,
        },
      ],
    },
    {
      id: "T-202",
      title: "Roll out retry metrics",
      note: "northwind/api · Tomorrow",
      group: "In progress",
      detail: "Expose backoff retry counts per webhook destination.",
      properties: [
        { label: "Status", value: "In progress", tone: "accent" as const },
        { label: "Repo", value: "northwind/api", mono: true },
        { label: "Priority", value: "Normal" },
        { label: "Due", value: "Tomorrow" },
        { label: "Related review", value: "northwind/api #108", command: "packs reviews show api-108" },
      ],
    },
    {
      id: "T-203",
      title: "Rotate staging webhook secret",
      note: "northwind/api · Blocked",
      group: "Blocked",
      detail: "Waiting for provider key window before updating secrets.",
      properties: [
        { label: "Status", value: "Blocked", tone: "bad" as const },
        { label: "Repo", value: "northwind/api", mono: true },
        { label: "Priority", value: "High", tone: "bad" as const },
        { label: "Due", value: "This week" },
      ],
    },
    {
      id: "T-200",
      title: "Audit mobile bottom bar targets",
      note: "northwind/web · Yesterday",
      group: "Done",
      detail: "All navigation actions meet 44 px touch targets.",
      properties: [
        { label: "Status", value: "Done", tone: "ok" as const },
        { label: "Repo", value: "northwind/web", mono: true },
        { label: "Priority", value: "Normal" },
        { label: "Due", value: "Yesterday" },
      ],
    },
  ];

  return {
    id: "board",
    name: "Sprint board",
    icon: "tasks" as const,
    layout: "board" as const,
    shortcut: "b",
    about: "Column board paired with record properties and confirmed actions.",
    entries: boardEntries,
    page: {
      blocks: [
        {
          kind: "metrics" as const,
          title: "Board status",
          items: [
            { label: "Total", value: "4" },
            { label: "Blocked", value: "1", tone: "bad" as const, command: "packs board show T-203" },
            { label: "Done", value: "1", tone: "ok" as const, command: "packs board show T-200" },
          ],
        },
        {
          kind: "section" as const,
          title: "Active sprint",
          note: "Cards keep a single canonical command across board, inspector, and Terminal.",
          blocks: [
            {
              kind: "columns" as const,
              columns: [
                {
                  title: "To do",
                  items: [
                    {
                      id: "T-201",
                      title: "Fix pagination focus reset",
                      note: "Today",
                      tone: "warn" as const,
                      command: "packs board show T-201",
                      meta: ["northwind/web", "High"],
                    },
                  ],
                },
                {
                  title: "In progress",
                  items: [
                    {
                      id: "T-202",
                      title: "Roll out retry metrics",
                      note: "Tomorrow",
                      tone: "accent" as const,
                      command: "packs board show T-202",
                      meta: ["northwind/api"],
                    },
                  ],
                },
                {
                  title: "Blocked",
                  items: [
                    {
                      id: "T-203",
                      title: "Rotate staging webhook secret",
                      note: "Waiting on provider",
                      tone: "bad" as const,
                      command: "packs board show T-203",
                      meta: ["northwind/api", "High"],
                    },
                  ],
                },
                {
                  title: "Done",
                  items: [
                    {
                      id: "T-200",
                      title: "Audit mobile bottom bar targets",
                      note: "Yesterday",
                      tone: "ok" as const,
                      command: "packs board show T-200",
                      meta: ["northwind/web"],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}
