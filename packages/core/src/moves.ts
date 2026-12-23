import { dayOld, STATION_OF, type FloorFlow, type FloorTicket } from "./floor";

/** One status a ticket took on. */
export interface StatusChange {
  /** The ticket's id. */
  item: string;
  /** Epoch milliseconds. */
  at: number;
  /** The ticket's version from this change on; null when another machine made it. */
  version: number | null;
  status: string;
}

/** What is read of an entry in Tomrade's history; its own entries fit as they are. */
export interface HistoryEntry {
  entityId: string;
  op: string;
  at: number;
  after: unknown;
  /** The fields it changed. */
  patch: Record<string, unknown> | null;
}

const versionOf = (entry: HistoryEntry) => (entry.after as { version?: number } | null)?.version ?? null;

/** The writes in one ticket's history that were not undone, newest first as they came. `version` is the ticket's own, if known. */
export function* standing<T extends HistoryEntry>(history: readonly T[], version = Infinity): Generator<T> {
  let newer = version + 1;
  for (const entry of history) {
    if (entry.op !== "create" && entry.op !== "update") continue;
    const its = versionOf(entry);
    if (its !== null) {
      // Undoing an older change sets the ticket back and leaves the later ones in the history, their versions used again.
      if (its >= newer) continue;
      newer = its;
    }
    yield entry;
  }
}

/** The status changes in one ticket's history, which comes newest first. They go out oldest first. */
export function statusChanges(history: readonly HistoryEntry[]): StatusChange[] {
  const changes: StatusChange[] = [];
  for (const entry of standing(history)) {
    const { entityId, at, patch } = entry;
    if (typeof patch?.status === "string") changes.push({ item: entityId, at, version: versionOf(entry), status: patch.status });
  }
  return changes.reverse();
}

/**
 * Counts the moves between stations in the 24 hours before `now`, and gives each ticket the time it reached
 * its status. `changes` holds each ticket's changes oldest first, starting with its last one before those
 * 24 hours. An undo puts a ticket's version back, so a change above the ticket's version was undone.
 */
export function countMoves<T extends FloorTicket & { version: number }>(
  tickets: readonly T[],
  changes: readonly StatusChange[],
  now: number
): { tickets: (T & { since?: number })[]; flows: FloorFlow[] } {
  const byItem = new Map<string, StatusChange[]>();
  for (const c of changes) {
    const same = byItem.get(c.item);
    if (same) same.push(c);
    else byItem.set(c.item, [c]);
  }

  const flows = new Map<string, FloorFlow>();
  const timed = tickets.map((t) => {
    let last: StatusChange | undefined;
    for (const c of byItem.get(t.id) ?? []) {
      if ((c.version !== null && c.version > t.version) || c.status === last?.status) continue;
      const from = last && STATION_OF.get(last.status);
      const to = STATION_OF.get(c.status);
      last = c;
      if (!from || !to || t.kind === "epic" || dayOld(c.at, now)) continue;
      const flow = flows.get(`${from} ${to}`) ?? { from, to, moved24h: 0 };
      flow.moved24h++;
      flows.set(`${from} ${to}`, flow);
    }
    return last?.status === t.status ? { ...t, since: last.at } : t;
  });
  return { tickets: timed, flows: [...flows.values()] };
}
