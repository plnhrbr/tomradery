import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { floorSnapshotSchema, type FloorInput } from "@tomradery/core";
import { writeFloorFiles } from "./floor-file";
import plugin from "./index";
import type { WindowState } from "./window";

interface Sandbox {
  projectId: string;
  createItem(title: string, patch?: Record<string, unknown>): { id: string; key: string };
  items(): FloorInput["tickets"];
  tool(name: string, args?: unknown): Promise<unknown>;
  updateItem(id: string, patch: Record<string, unknown>): unknown;
  statusItems(): Promise<{ id: string; text: string }[]>;
  sidebarModules(): Promise<{ id: string; rows?: { label: string; count?: number | string; href?: string }[] }[]>;
  command(id: string): Promise<unknown>;
  surfaces: { opened(): { id: string; kind: string; state: WindowState; closed: boolean }[] };
  check(name: string, ok: boolean, detail?: string): void;
}

/** Run by `tomrade-plugin test` against a throwaway project; `t.check` records a result. */
export default async function scenario(t: Sandbox) {
  const ticket = t.createItem("Write the README", { status: "doing" });
  const open = await t.tool("tomradery_count_open");
  t.check("counts open issues", typeof open === "number" && open > 0, String(open));
  const status = await t.statusItems();
  t.check("shows the count in the status bar", status.some((s) => s.id === "tomradery"));

  const fresh = await t.tool("tomradery_workers");
  t.check("starts without workers", JSON.stringify(fresh) === "[]", JSON.stringify(fresh));

  const card = (await t.tool("get_settings", { section: "tomradery.floor_file" })) as {
    value: Record<string, boolean>;
    schema: { properties: Record<string, { description: string }> };
  };
  const shown = card.schema.properties[t.projectId].description;
  t.check("the floor file is off by default", card.value[t.projectId] === false && !existsSync(shown));
  t.check("its setting shows the full path", path.isAbsolute(shown) && shown.endsWith(".json"), shown);
  /** Data directories for the copies below, beside the plugin's own files. */
  const scratch = path.dirname(path.dirname(shown));

  // The sandbox sends no hooks, so a second copy of the plugin gets a context that lets us send them.
  let handle: (call: unknown) => unknown = () => "never registered";
  let list: (args: unknown, inv: unknown) => unknown = () => null;
  let tick: (() => unknown) | undefined;
  let openWindow: (scope: unknown) => unknown = () => null;
  let closeWindow = () => {};
  const sent: WindowState[] = [];
  const hourAgo = Date.now() - 60 * 60 * 1000;
  await plugin.apply(
    {
      agent: { cliHook: async (spec: { handle: typeof handle }) => void (handle = spec.handle) },
      tools: { register: async (tool: { name: string; execute: typeof list }) => void (tool.name === "tomradery_workers" && (list = tool.execute)) },
      contributions: {
        statusItem: async () => {},
        sidebarModule: async () => {},
        layout: async () => {},
        command: async (def: { run: typeof openWindow }) => void (openWindow = def.run)
      },
      surfaces: {
        open: async (spec: { initialState: WindowState; onClose(): void }) => {
          sent.push(spec.initialState);
          closeWindow = spec.onClose;
          return { setState: async (state: WindowState) => void sent.push(state) };
        }
      },
      items: { list: async () => t.items() },
      db: {
        migrate: async () => {},
        isOpen: async () => false,
        // It moved from Ready to Build an hour ago.
        all: async () => ["todo", "doing"].map((status) => ({ item: ticket.id, at: hourAgo, version: null, status }))
      },
      // One ticket is in Verifying since an hour ago; every ticket also left it by a person's hand just now, as far as this says.
      oplog: {
        history: async () => [
          { op: "update", by: "human", at: Date.now(), before: { status: "verifying" }, after: { status: "verifying" }, patch: { status: "doing" } },
          { at: hourAgo, after: { status: "verifying" } }
        ]
      },
      dataDir: path.join(scratch, "copy"),
      projects: { list: async () => [{ id: t.projectId, name: "Radery", keyPrefix: "RAD", archived: false }] },
      settings: { register: async () => {}, get: async () => ({ [t.projectId]: true, dailyBudget: 5 }) },
      on: () => {},
      effect: () => {},
      // The floor file's, until the window opens; then the window's.
      interval: (fn: () => unknown, ms: number) => {
        if (ms === 1000) tick = fn;
        return () => void (tick = undefined);
      }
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

  const asks = [t.createItem("Accept the design", { status: "verifying" }), t.createItem("Pick a name", { labels: ["needs-person"] })];
  await tick?.();
  const written = readFileSync(path.join(scratch, "copy", "floor", path.basename(shown)), "utf8");
  const snapshot = floorSnapshotSchema.parse(JSON.parse(written));
  t.check("the floor file lists the same workers", JSON.stringify(snapshot.workers) === seen, written);
  const marked = snapshot.items.filter((i) => i.needsPerson).map((i) => i.key);
  t.check("it marks what waits on a person", marked.join() === asks.map((i) => i.key).sort().join(), marked.join());
  t.check(
    "its desk counts them, and says since when",
    snapshot.desk?.waiting === 2 && Date.parse(snapshot.desk.oldestSince ?? "") === Math.floor(hourAgo / 1000) * 1000,
    JSON.stringify(snapshot.desk)
  );

  t.check(
    "it holds today's decisions and the budget",
    snapshot.desk?.decidedToday === t.items().length && snapshot.desk.budget === 5,
    JSON.stringify(snapshot.desk)
  );
  t.check("it counts the moves", JSON.stringify(snapshot.flows) === '[{"from":"ready","to":"build","moved24h":1}]', JSON.stringify(snapshot.flows));
  const since = snapshot.items.find((i) => i.key === ticket.key)?.since;
  t.check("it says since when a ticket is at its station", Date.parse(since ?? "") === Math.floor(hourAgo / 1000) * 1000, since);

  await openWindow({ projectId: t.projectId });
  const states = () => sent.at(-1)!.snapshot.workers.map((w) => w.state).join();
  t.check("the window opens with the workers", sent.length === 1 && states() === "working,waiting", states());
  const realNow = Date.now;
  Date.now = () => realNow() + 60_000;
  await tick?.();
  t.check("sends nothing while nothing changes", sent.length === 1, String(sent.length));
  Date.now = () => realNow() + 16 * 60_000;
  await tick?.();
  t.check("tells of a worker that went stuck", sent.length === 2 && states() === "stuck,waiting", states());
  hook("session-end", `${secret}-1`);
  await tick?.();
  t.check("and of one that is gone", sent.length === 3 && states() === "gone,waiting", states());
  Date.now = realNow;
  t.check("nothing of a session reaches the window", !JSON.stringify(sent).includes(secret));
  closeWindow();
  t.check("closing the window stops its updates", tick === undefined);

  const flows = async () => JSON.stringify(await t.tool("tomradery_flows"));
  t.check("starts without moves", (await flows()) === "[]", await flows());
  t.updateItem(ticket.id, { title: "Write a better README" });
  t.updateItem(ticket.id, { status: "verifying" });
  t.updateItem(ticket.id, { status: "doing" });
  t.updateItem(ticket.id, { status: "verifying" });
  const moved = await flows();
  t.check("counts the moves it hears of", moved === '[{"from":"build","to":"review","moved24h":2},{"from":"review","to":"build","moved24h":1}]', moved);

  await Promise.all([t.command("tomradery.window"), t.command("tomradery.window")]);
  const windows = () => t.surfaces.opened().filter((s) => !s.closed);
  const stationInWindow = () => windows()[0].state.snapshot.items.find((i) => i.key === ticket.key)?.station;
  t.check("opened twice, there is one floor window", windows().length === 1 && windows()[0].kind === "window", `${windows().length} open`);
  t.check("it shows the project's tickets", stationInWindow() === "review" && windows()[0].state.titles[ticket.key] === "Write a better README");
  t.updateItem(ticket.id, { status: "done" });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  t.check("a change reaches it within two seconds", stationInWindow() === "ship", stationInWindow());

  // The desk starts empty: nothing is left in Verifying.
  for (const { id } of [ticket, ...asks]) t.updateItem(id, { status: "done" });
  const desk = async () => {
    const [today, ...rows] = (await t.sidebarModules()).find((m) => m.id === "tomradery.desk")?.rows ?? [];
    return { status: (await t.statusItems()).find((s) => s.id === "tomradery.desk")?.text, today: today.count, rows };
  };
  const empty = await desk();
  t.check("an empty desk is one friendly line", !empty.status && empty.rows.length === 1 && !empty.rows[0].href, JSON.stringify(empty));

  const hours = (await t.tool("get_settings", { section: "tomradery.desk" })) as { value: unknown };
  t.check(
    "settings hold the budget and the desk's hours",
    JSON.stringify(hours.value) === '{"dailyBudget":8,"opens":"09:00","closes":"17:00"}',
    JSON.stringify(hours)
  );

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
  const decided = await desk();
  t.check("a decided ticket leaves the desk", !decided.status);
  // Before these two: the README ticket, whose first move out of Verifying was put back, and the first two asks.
  t.check("today's decisions show against the budget", full.today === "3 of 8" && decided.today === "5 of 8", `${full.today}, ${decided.today}`);
  t.updateItem(first.id, { status: "verifying" });
  t.check("putting a ticket back takes its decision back", (await desk()).today === "4 of 8", String((await desk()).today));
  t.updateItem(first.id, { status: "done" });

  await floorFile(t, path.join(scratch, "writer"), path.basename(shown));
}

/** The writer alone, on a clock and a context the test can turn. */
async function floorFile(t: Sandbox, dataDir: string, name: string) {
  const dir = path.join(dataDir, "floor");
  const file = path.join(dir, name);
  const warnings: unknown[][] = [];
  const heard: Record<string, (event?: unknown) => unknown> = {};
  let enabled = false;
  let answer = async () => ({ [t.projectId]: enabled });
  let tick: () => unknown = () => {};
  let unload = () => {};
  let floor: Partial<FloorInput> = {};
  let whileReading = () => {};
  let clock = Date.parse("2026-12-23T06:30:00Z");
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    await writeFloorFiles(
      {
        dataDir,
        logger: { warn: (...args: unknown[]) => void warnings.push(args) },
        projects: { list: async () => [{ id: t.projectId, name: "Radery", keyPrefix: "RAD", archived: false }] },
        settings: { register: async () => {}, get: () => answer() },
        on: (event: string, listener: () => unknown) => void (heard[event] = listener),
        effect: (fn: () => () => void) => void (unload = fn()),
        interval: (fn: () => unknown) => void (tick = fn)
      } as never,
      async () => {
        whileReading();
        return { tickets: t.items(), ...floor };
      }
    );
    const after = async (ms: number) => {
      clock += ms;
      await tick();
    };
    const turn = (to: boolean) => {
      enabled = to;
      return heard["settings.changed"]();
    };
    const change = () => heard.write({ projectId: t.projectId });
    const read = () => floorSnapshotSchema.parse(JSON.parse(readFileSync(file, "utf8")));

    await after(1000);
    t.check("writes nothing while off", !existsSync(dir));

    await turn(true);
    await after(1000);
    const first = read();
    t.check(
      "a floor without workers and flows is valid",
      first.project === "RAD" && first.items.length > 0 && !first.workers.length && !first.flows.length
    );
    t.check("no temporary file stays", readdirSync(dir).join() === path.basename(file), readdirSync(dir).join());

    floor = {
      workers: [{ id: "s-1", station: "build", engine: "pi", state: "working", item: null, since: "2026-12-23T06:00:00Z" }],
      flows: [{ from: "ready", to: "build", moved24h: 7 }]
    };
    change();
    await after(500);
    t.check("a change within a second waits", read().at === first.at);
    await after(500);
    const second = read();
    t.check("then it is written, with workers and flows", second.workers.length === 1 && second.flows.length === 1);
    for (let s = 0; s < 10; s++) await after(1000);
    t.check("without a change it is left alone", read().at === second.at);
    for (let s = 0; s < 9; s++) await after(1000);
    t.check("but it is rewritten within 20 seconds", read().at > second.at, read().at);

    whileReading = () => void turn(false);
    change();
    await after(1000);
    t.check("turning it off removes the file, also during a write", !existsSync(file));
    whileReading = () => {};

    const normal = answer;
    let late: (value: Record<string, boolean>) => void = () => {};
    answer = () => new Promise((resolve) => (late = resolve));
    const slow = turn(true);
    answer = normal;
    await turn(false);
    late({ [t.projectId]: true });
    await slow;
    await after(1000);
    t.check("a slow answer from Settings does not undo a newer one", !existsSync(file));

    // A plain file where the folder belongs: every write fails.
    rmSync(dir, { recursive: true, force: true });
    writeFileSync(dir, "");
    await turn(true);
    for (let s = 0; s < 60; s++) await after(1000);
    t.check("a failing write is logged once", warnings.length === 1, JSON.stringify(warnings));

    rmSync(dir);
    await after(20_000);
    t.check("it recovers by itself", existsSync(file));
    unload();
    t.check("unloading removes the file", !existsSync(dir));
  } finally {
    Date.now = realNow;
  }
}
