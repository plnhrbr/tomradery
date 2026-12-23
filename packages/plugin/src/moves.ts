import { countMoves, statusChanges, type StatusChange } from "@tomradery/core";
import type { PluginContext } from "@tomradex/plugin-sdk";

const TABLE = "plugin_tomradery_moves";
const DAY = 24 * 60 * 60 * 1000;
// ponytail: a ticket with more writes than this since its last status change keeps what the table knew; page if that shows.
const HISTORY = 200;

/**
 * Keeps every ticket's status changes of the last 24 hours, and the last one before them, in the plugin's own
 * table. Returns what a snapshot takes from it: the tickets with a true `since`, and the flows.
 */
export async function trackMoves(ctx: Pick<PluginContext, "db" | "items" | "oplog" | "projects" | "on" | "logger">) {
  await ctx.db.migrate(
    [
      {
        version: 1,
        up: `CREATE TABLE ${TABLE} (project_id TEXT NOT NULL, item TEXT NOT NULL, at INTEGER NOT NULL, version INTEGER, status TEXT NOT NULL);
             CREATE INDEX ${TABLE}_item ON ${TABLE}(item, at);`
      }
    ],
    { tables: { [TABLE]: { project: "project_id", export: false } } }
  );

  // One job at a time, so an older reading of a history never lands on a newer one.
  let queue = Promise.resolve();
  const enqueue = (job: () => Promise<void>) => {
    queue = queue.then(job).catch((error) => ctx.logger.warn("could not record moves", error));
  };

  /** Replaces what the table holds of a ticket with what its history says now, and prunes. */
  const read = async (projectId: string, item: string) => {
    const history = await ctx.oplog.history(projectId, "item", item, HISTORY);
    const from = history.length < HISTORY ? 0 : history[history.length - 1].at;
    const cutoff = Date.now() - DAY;
    await ctx.db.batch(projectId, [
      { sql: `DELETE FROM ${TABLE} WHERE item = ? AND at >= ?`, params: [item, from] },
      ...statusChanges(history).map((c) => ({
        sql: `INSERT INTO ${TABLE} (project_id, item, at, version, status) VALUES (?, ?, ?, ?, ?)`,
        params: [projectId, item, c.at, c.version, c.status]
      })),
      {
        // The last change before the 24 hours stays: it says where the first move came from, and since when a ticket waits.
        sql: `DELETE FROM ${TABLE} WHERE at <= ? AND EXISTS (SELECT 1 FROM ${TABLE} AS later
              WHERE later.item = ${TABLE}.item AND later.at <= ? AND (later.at, later.rowid) > (${TABLE}.at, ${TABLE}.rowid))`,
        params: [cutoff, cutoff]
      }
    ]);
  };

  /** Reads the history of every ticket written to since its last known status change. */
  const catchUp = async (projectId: string) => {
    const rows = await ctx.db.all<{ item: string; at: number }>(projectId, `SELECT item, MAX(at) AS at FROM ${TABLE} GROUP BY item`);
    const known = new Map(rows.map((r) => [r.item, r.at]));
    for (const { id, updatedAt } of await ctx.items.list({ projectId })) {
      if (updatedAt > (known.get(id) ?? -1)) await read(projectId, id);
    }
  };

  ctx.on("write", ({ projectId, entity, id }) => {
    if (entity === "item") enqueue(() => read(projectId, id));
  });
  ctx.on("project.opened", (projectId) => enqueue(() => catchUp(projectId)));
  for (const { id } of await ctx.projects.list()) {
    if (await ctx.db.isOpen(id)) enqueue(() => catchUp(id));
  }

  return async (projectId: string) => {
    await queue;
    const changes = await ctx.db.all<StatusChange>(projectId, `SELECT item, at, version, status FROM ${TABLE} ORDER BY at, rowid`);
    return countMoves(await ctx.items.list({ projectId }), changes, Date.now());
  };
}
