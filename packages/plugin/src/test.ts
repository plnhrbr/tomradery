/** Run by `tomrade-plugin test` against a throwaway project; `t.check` records a result. */
export default async function scenario(t: {
  createItem(title: string, patch?: Record<string, unknown>): { id: string };
  tool(name: string, args?: unknown): Promise<unknown>;
  projectId: string;
  updateItem(id: string, patch: Record<string, unknown>): unknown;
  statusItems(): Promise<{ id: string; text: string }[]>;
  sidebarModules(): Promise<{ id: string; rows?: { label: string; href?: string }[] }[]>;
  check(name: string, ok: boolean, detail?: string): void;
}) {
  t.createItem("Write the README");
  const open = await t.tool("tomradery_count_open");
  t.check("counts open issues", typeof open === "number" && open > 0, String(open));
  const status = await t.statusItems();
  t.check("shows the count in the status bar", status.some((s) => s.id === "tomradery"));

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
