import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, test } from "vitest";
import { trackMoves } from "./moves";

const HOUR = 60 * 60 * 1000;
type Listener = (event: unknown) => void;

/** One ticket with its history, and a real SQLite table under the code; Tomrade's sandbox can neither undo nor restart. */
function world() {
  const now = Date.now();
  const db = new DatabaseSync(":memory:");
  const listeners = new Map<string, Listener>();
  const w = {
    now,
    item: { id: "a", key: "RAD-1", kind: "ticket", status: "backlog", version: 0, updatedAt: 0, blockedBy: [] },
    history: [] as unknown[],
    reads: 0,
    warnings: [] as unknown[],
    versions: () => db.prepare("SELECT version FROM plugin_tomradery_moves ORDER BY version").all().map((r) => r.version),
    emit: (event: string, payload: unknown) => listeners.get(event)?.(payload),
    write(status: string, hoursAgo: number) {
      const at = now - hoursAgo * HOUR;
      const version = w.item.version + 1;
      w.item = { ...w.item, status, version, updatedAt: at };
      w.history = [{ entityId: "a", op: version === 1 ? "create" : "update", at, after: { version }, patch: { status } }, ...w.history];
    },
    start: () =>
      trackMoves({
        db: {
          migrate: async (steps: { up: string }[]) => {
            if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table'").get()) db.exec(steps[0].up);
          },
          isOpen: async () => true,
          all: async (_: string, sql: string, params: SQLInputValue[] = []) => db.prepare(sql).all(...params),
          batch: async (_: string, statements: { sql: string; params?: SQLInputValue[] }[]) => {
            for (const { sql, params = [] } of statements) db.prepare(sql).run(...params);
          }
        },
        items: { list: async () => [w.item] },
        oplog: {
          history: async () => {
            w.reads++;
            return w.history;
          }
        },
        projects: { list: async () => [{ id: "p" }] },
        on: (event: string, listener: Listener) => void listeners.set(event, listener),
        logger: { warn: (...args: unknown[]) => void w.warnings.push(args) }
      } as never),
    async shown(read: Awaited<ReturnType<typeof trackMoves>>) {
      const { flows, tickets } = await read("p");
      return [flows.map((f) => `${f.from}>${f.to} ${f.moved24h}`).join(), (now - (tickets[0].since ?? NaN)) / HOUR];
    }
  };
  return w;
}

test("reads the recent history at start, and prunes all but a ticket's last older row", async () => {
  const w = world();
  w.write("backlog", 50);
  w.write("todo", 30);
  w.write("doing", 5);
  expect(await w.shown(await w.start())).toEqual(["ready>build 1", 5]);
  expect(w.versions()).toEqual([2, 3]);
  expect(w.warnings).toEqual([]);
});

test("the count survives a restart, from the table alone", async () => {
  const w = world();
  w.write("todo", 30);
  w.write("doing", 5);
  await w.shown(await w.start());
  w.reads = 0;
  expect(await w.shown(await w.start())).toEqual(["ready>build 1", 5]);
  expect(w.reads).toBe(0);
  // What was written while the plugin was off is read at the next start.
  w.write("verifying", 1);
  expect(await w.shown(await w.start())).toEqual(["ready>build 1,build>review 1", 1]);
});

test("an undone change stops counting at once, and stays out after the next write", async () => {
  const w = world();
  w.write("todo", 30);
  const [before, history] = [w.item, w.history];
  w.write("doing", 5);
  const read = await w.start();
  expect(await w.shown(read)).toEqual(["ready>build 1", 5]);
  // Tomrade restores the ticket and drops the history entry, without a write event.
  w.item = before;
  w.history = history;
  expect(await w.shown(read)).toEqual(["", 30]);
  w.write("cancelled", 1);
  w.emit("write", { projectId: "p", entity: "item", id: "a" });
  expect(await w.shown(read)).toEqual(["", 1]);
  expect(w.versions()).toEqual([1, 2]);
});
