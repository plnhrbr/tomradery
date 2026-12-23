import { z } from "zod";
import { deskQueue, isOpen, waitsOnPerson } from "./desk";

/** The six stations in work order, the order a floor draws them in. A snapshot lists them by id. */
export const STATIONS = [
  { id: "intake", label: "Intake" },
  { id: "ready", label: "Ready" },
  { id: "build", label: "Build" },
  { id: "review", label: "Review" },
  { id: "ship", label: "Ship" },
  { id: "desk", label: "Decision desk" }
] as const;

const count = z.int().nonnegative();
const time = z.iso.datetime();
const stationId = z.enum(STATIONS.map((s) => s.id));
// Strings a caller supplies are held to a shape without spaces, "@" or "/", so prose, addresses and paths are refused.
const slug = z.string().regex(/^[\w-]+$/);
const ticketKey = z.string().regex(/^[\p{L}\p{N}_]+-\d+$/u);

const stationSchema = z.object({
  id: stationId,
  label: z.string(),
  count,
  blocked: count,
  oldestSince: time.nullable()
});

const itemSchema = z.object({
  key: ticketKey,
  station: stationId.exclude(["desk"]),
  since: time,
  blocked: z.boolean(),
  needsPerson: z.boolean(),
  worker: slug.nullable()
});

const workerSchema = z.object({
  id: slug,
  station: stationId,
  engine: slug,
  state: z.enum(["working", "waiting", "stuck", "gone"]),
  /** Null when the session has no ticket on the floor. */
  item: ticketKey.nullable(),
  since: time
});

const flowSchema = z.object({ from: stationId, to: stationId, moved24h: count });

const deskSchema = z.object({ waiting: count, oldestSince: time.nullable(), decidedToday: count, budget: count });

/** Contracts/floor-snapshot-v1.md. Unknown fields are dropped; an unknown `v` is refused. */
export const floorSnapshotSchema = z.object({
  v: z.literal(1),
  project: z.string().regex(/^[\p{L}\p{N}_]+$/u),
  at: time,
  stations: z
    .array(stationSchema)
    .length(STATIONS.length)
    .refine((all) => new Set(all.map((s) => s.id)).size === STATIONS.length, "every station must be present once"),
  items: z.array(itemSchema),
  workers: z.array(workerSchema),
  flows: z.array(flowSchema),
  desk: deskSchema.nullable()
});

export type StationId = z.infer<typeof stationId>;
export type FloorStation = z.infer<typeof stationSchema>;
export type FloorItem = z.infer<typeof itemSchema>;
export type FloorWorker = z.infer<typeof workerSchema>;
export type FloorFlow = z.infer<typeof flowSchema>;
export type FloorDesk = z.infer<typeof deskSchema>;
export type FloorSnapshot = z.infer<typeof floorSnapshotSchema>;

/** What the floor needs of a ticket; Tomrade's own items fit as they are. Times are epoch milliseconds. */
export interface FloorTicket {
  id: string;
  key: string;
  kind: string;
  status: string;
  labels: readonly string[];
  updatedAt: number;
  /** Ids of the items that block this one. */
  blockedBy: readonly string[];
  /** When it reached its station, if known; otherwise `updatedAt` stands in. */
  since?: number;
  /** When it began waiting on a person, if known (see `waitingSince`); otherwise `updatedAt` stands in. */
  waitingSince?: number;
}

export interface FloorInput {
  /** The project's key prefix, such as "RAD". */
  project: string;
  /** All of the project's tickets: a blocker missing from this list counts as closed. */
  tickets: readonly FloorTicket[];
  workers?: readonly FloorWorker[];
  flows?: readonly FloorFlow[];
  /** The day's decisions and their budget; zeros when left out. What waits is worked out from the tickets. */
  desk?: Pick<FloorDesk, "decidedToday" | "budget">;
  /** The current time, in epoch milliseconds. */
  now: number;
}

const DAY = 24 * 60 * 60 * 1000;

export const STATION_OF = new Map<string, FloorItem["station"]>([
  ["backlog", "intake"],
  ["todo", "ready"],
  ["doing", "build"],
  ["verifying", "review"],
  ["done", "ship"]
]);

export const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
// Code-unit order, not localeCompare: the same on every machine.
const by =
  <T>(sortKey: (value: T) => string) =>
  (a: T, b: T) =>
    sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0;

/** Whether a time is 24 hours old at `now`: compared as written, in whole seconds, so the snapshot's own times agree with what it holds. */
export const dayOld = (at: number, now: number) => iso(at) <= iso(now - DAY);

/** Where a ticket stands at `now`; undefined when it is not on the floor. */
export function stationOf(t: FloorTicket, now: number): FloorItem["station"] | undefined {
  const station = STATION_OF.get(t.status);
  const left = station === "ship" && dayOld(t.since ?? t.updatedAt, now);
  return t.kind === "epic" || left ? undefined : station;
}

/** Turns a project's tickets into a version 1 floor snapshot. Throws when a key or id does not look like one. */
export function buildFloor(input: FloorInput): FloorSnapshot {
  const { project, tickets, now } = input;
  const waiting = deskQueue(tickets);
  const desk: FloorDesk = {
    decidedToday: 0,
    budget: 0,
    ...input.desk,
    waiting: waiting.length,
    oldestSince: waiting.length ? iso(waiting[0].since) : null
  };
  const open = new Set(tickets.filter(isOpen).map((t) => t.id));
  const workers = [...(input.workers ?? [])].sort(by((w) => w.id));

  const items: FloorItem[] = [];
  for (const t of tickets) {
    const station = stationOf(t, now);
    if (!station) continue;
    items.push({
      key: t.key,
      station,
      since: iso(t.since ?? t.updatedAt),
      blocked: isOpen(t) && t.blockedBy.some((id) => open.has(id)),
      needsPerson: waitsOnPerson(t),
      worker: workers.find((w) => w.item === t.key && w.state !== "gone")?.id ?? null
    });
  }
  items.sort(by((i) => i.key));

  const onFloor = new Set(items.map((i) => i.key));
  const stations = STATIONS.map(({ id, label }): FloorStation => {
    if (id === "desk") {
      return { id, label, count: desk.waiting, blocked: 0, oldestSince: desk.oldestSince };
    }
    const here = items.filter((i) => i.station === id);
    return {
      id,
      label,
      count: here.length,
      blocked: here.filter((i) => i.blocked).length,
      oldestSince: here.map((i) => i.since).sort()[0] ?? null
    };
  }).sort(by((s) => s.id));

  // Parsing is the last gate: it drops every field the contract does not name.
  return floorSnapshotSchema.parse({
    v: 1,
    project,
    at: iso(now),
    stations,
    items,
    workers: workers.map((w) => ({ ...w, item: w.item !== null && onFloor.has(w.item) ? w.item : null })),
    flows: (input.flows ?? []).filter((f) => f.moved24h > 0).sort(by((f) => `${f.from} ${f.to} ${f.moved24h}`)),
    desk
  });
}
