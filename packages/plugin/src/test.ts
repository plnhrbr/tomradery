import plugin from "./index";

/** Run by `tomrade-plugin test` against a throwaway project; `t.check` records a result. */
export default async function scenario(t: {
  projectId: string;
  createItem(title: string, patch?: Record<string, unknown>): { id: string; key: string };
  items(): unknown[];
  tool(name: string, args?: unknown): Promise<unknown>;
  updateItem(id: string, patch: Record<string, unknown>): unknown;
  statusItems(): Promise<{ id: string; text: string }[]>;
  sidebarModules(): Promise<{ id: string; rows?: { label: string; href?: string }[] }[]>;
  check(name: string, ok: boolean, detail?: string): void;
}) {
  const ticket = t.createItem("Write the README", { status: "doing" });
  const open = await t.tool("tomradery_count_open");
  t.check("counts open issues", typeof open === "number" && open > 0, String(open));
  const status = await t.statusItems();
  t.check("shows the count in the status bar", status.some((s) => s.id === "tomradery"));

  const fresh = await t.tool("tomradery_workers");
  t.check("starts without workers", JSON.stringify(fresh) === "[]", JSON.stringify(fresh));

  // The sandbox sends no hooks, so a second copy of the plugin gets a context that lets us send them.
  let handle: (call: unknown) => unknown = () => "never registered";
  let list: (args: unknown, inv: unknown) => unknown = () => null;
  await plugin.apply(
    {
      agent: { cliHook: async (spec: { handle: typeof handle }) => void (handle = spec.handle) },
      tools: { register: async (tool: { name: string; execute: typeof list }) => void (tool.name === "tomradery_workers" && (list = tool.execute)) },
      contributions: { statusItem: async () => {}, sidebarModule: async () => {}, layout: async () => {} },
      items: { list: async () => t.items() },
      db: { migrate: async () => {} },
      projects: { list: async () => [] },
      on: () => {},
      interval: () => {}
    } as never,
    undefined as never
  );
  const secret = "zelda-quux";
  const hook = (event: string, sessionId: string, projectId = t.projectId) =>
    handle({
      event,
      agent: "claude-code",
      answerable: true,
      projectId,
      sessionId,
      ticket: ticket.key,
      cwd: `/Users/${secret}`,
      tool: { name: secret, input: { command: secret }, output: secret },
      text: secret,
      raw: { prompt: secret }
    });
  const answers = [hook("pre-tool", `${secret}-1`), hook("stop", `${secret}-2`), hook("prompt", `${secret}-3`, "another project")];
  t.check("never answers a hook", answers.every((a) => a === undefined));

  const workers = (await list({}, { projectId: t.projectId })) as Record<string, unknown>[];
  const seen = JSON.stringify(workers);
  t.check("lists this project's sessions at their ticket's station", workers.length === 2 && workers.every((w) => w.item === ticket.key && w.station === "build"), seen);
  t.check("a stopped session waits", workers.map((w) => w.state).join() === "working,waiting", seen);
  t.check("nothing of the session itself shows", !seen.includes(secret) && workers.map((w) => w.id).join() === "s-1,s-2", seen);

  const flows = async () => JSON.stringify(await t.tool("tomradery_flows"));
  t.check("starts without moves", (await flows()) === "[]", await flows());
  t.updateItem(ticket.id, { title: "Write a better README" });
  t.updateItem(ticket.id, { status: "verifying" });
  t.updateItem(ticket.id, { status: "doing" });
  t.updateItem(ticket.id, { status: "verifying" });
  const moved = await flows();
  t.check("counts the moves it hears of", moved === '[{"from":"build","to":"review","moved24h":2},{"from":"review","to":"build","moved24h":1}]', moved);

  // The desk starts empty: nothing is left in Verifying.
  t.updateItem(ticket.id, { status: "done" });
  const desk = async () => ({
    status: (await t.statusItems()).find((s) => s.id === "tomradery.desk")?.text,
    rows: (await t.sidebarModules()).find((m) => m.id === "tomradery.desk")?.rows ?? []
  });
  const empty = await desk();
  t.check("an empty desk is one friendly line", !empty.status && empty.rows.length === 1 && !empty.rows[0].href, JSON.stringify(empty));

  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  const first = t.createItem("Accept the design", { status: "verifying" });
  await pause();
  const second = t.createItem("Pick a name", { labels: ["needs-person"] });
  await pause();
  t.updateItem(first.id, { title: "Accept the new design" });
  const full = await desk();
  t.check("the status bar counts what waits", full.status === "2 waiting · 0m", full.status);
  t.check(
    "the longest wait is first, and an edit does not restart it",
    full.rows.length === 2 && full.rows[0].label.endsWith("Accept the new design") && full.rows[1].label.endsWith("Pick a name"),
    JSON.stringify(full.rows)
  );
  t.check("a row links to its ticket", full.rows.every((r) => r.href?.startsWith(`tomrade://item/${t.projectId}/`)));
  t.updateItem(first.id, { status: "done" });
  t.updateItem(second.id, { labels: [] });
  t.check("a decided ticket leaves the desk", !(await desk()).status);
}
