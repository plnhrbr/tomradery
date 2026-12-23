/** Run by `tomrade-plugin test` against a throwaway project; `t.check` records a result. */
export default async function scenario(t: {
  createItem(title: string, patch?: Record<string, unknown>): { id: string };
  tool(name: string, args?: unknown): Promise<unknown>;
  statusItems(): Promise<{ id: string; text: string }[]>;
  check(name: string, ok: boolean, detail?: string): void;
}) {
  t.createItem("Write the README");
  const open = await t.tool("tomradery_count_open");
  t.check("counts open issues", typeof open === "number" && open > 0, String(open));
  const status = await t.statusItems();
  t.check("shows the count in the status bar", status.some((s) => s.id === "tomradery"));
}
