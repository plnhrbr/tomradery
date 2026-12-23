import { expect, test } from "vitest";
import golden from "../fixtures/floor-v1.json";
import { buildFloor, floorSnapshotSchema, STATIONS, type FloorInput, type FloorTicket } from "./index";

const now = Date.parse("2026-12-23T06:30:00Z");
const HOUR = 60 * 60 * 1000;

const ticket = (n: number, status: string, hoursAgo: number, rest: Partial<FloorTicket> = {}): FloorTicket => ({
  id: `id-${n}`,
  key: `RAD-${n}`,
  kind: "ticket",
  status,
  labels: [],
  updatedAt: now - hoursAgo * HOUR,
  blockedBy: [],
  ...rest
});

/** The input behind fixtures/floor-v1.json. */
const input: FloorInput = {
  project: "RAD",
  now,
  tickets: [
    ticket(1, "backlog", 50, { kind: "epic" }),
    ticket(2, "done", 2),
    ticket(3, "done", 24),
    ticket(4, "cancelled", 1),
    ticket(5, "verifying", 1, { since: now - 5 * HOUR, waitingSince: now - 5 * HOUR }),
    ticket(6, "doing", 3, { blockedBy: ["id-2", "id-4"] }),
    ticket(7, "doing", 1, { blockedBy: ["id-6"] }),
    ticket(8, "todo", 6, { blockedBy: ["id-2", "id-7"] }),
    ticket(9, "backlog", 30),
    ticket(10, "backlog", 40)
  ],
  workers: [
    { id: "s-3", station: "ship", engine: "codex", state: "gone", item: "RAD-2", since: "2026-12-23T06:27:00Z" },
    { id: "s-1", station: "build", engine: "claude-code", state: "working", item: "RAD-6", since: "2026-12-23T05:12:00Z" },
    { id: "s-2", station: "intake", engine: "pi", state: "waiting", item: null, since: "2026-12-23T06:00:00Z" }
  ],
  flows: [
    { from: "ready", to: "build", moved24h: 7 },
    { from: "review", to: "build", moved24h: 0 },
    { from: "build", to: "review", moved24h: 4 }
  ],
  desk: { decidedToday: 3, budget: 8 }
};

const station = (floor: ReturnType<typeof buildFloor>, id: string) => floor.stations.find((s) => s.id === id);

test("builds the golden example", () => {
  expect(buildFloor(input)).toStrictEqual(golden);
  expect(floorSnapshotSchema.parse(golden)).toStrictEqual(golden);
});

test("an empty project still has all six stations", () => {
  const floor = buildFloor({ project: "RAD", tickets: [], now });
  expect(floor.stations.map((s) => s.id).sort()).toEqual(STATIONS.map((s) => s.id).sort());
  expect(floor.stations.every((s) => s.count === 0 && s.blocked === 0 && s.oldestSince === null)).toBe(true);
  expect(floor).toMatchObject({ v: 1, items: [], workers: [], flows: [] });
  expect(floor.desk).toEqual({ waiting: 0, oldestSince: null, decidedToday: 0, budget: 0 });
});

test("a done ticket leaves Ship after 24 hours", () => {
  const ship = (since: number, at = now) =>
    station(buildFloor({ project: "RAD", tickets: [ticket(1, "done", 0, { since })], now: at }), "ship")?.count;
  expect(ship(now - 24 * HOUR + 1000)).toBe(1);
  expect(ship(now - 24 * HOUR)).toBe(0);
  // Both times are written as whole seconds, exactly 24 hours apart.
  expect(ship(now + 500 - 24 * HOUR + 1, now + 500)).toBe(0);
});

test("a ticket is blocked only by an open item", () => {
  const blockedBy = (status: string) =>
    buildFloor({
      project: "RAD",
      tickets: [ticket(1, status, 1), ticket(2, "todo", 1, { blockedBy: ["id-1"] })],
      now
    }).items.find((i) => i.key === "RAD-2")?.blocked;
  expect(["backlog", "todo", "doing", "verifying", "done", "cancelled"].map(blockedBy)).toEqual([
    true,
    true,
    true,
    true,
    false,
    false
  ]);
});

test("a worker never names a ticket that is not on the floor", () => {
  const floor = buildFloor({
    project: "RAD",
    tickets: [ticket(1, "doing", 1, { kind: "epic" })],
    workers: [{ id: "s-1", station: "build", engine: "pi", state: "working", item: "RAD-1", since: "2026-12-23T06:00:00Z" }],
    now
  });
  expect(floor.workers[0].item).toBeNull();
});

test("the order of the input does not matter", () => {
  const flows: FloorInput["flows"] = [...input.flows!, { from: "ready", to: "build", moved24h: 2 }];
  const reversed = {
    ...input,
    tickets: input.tickets.map((t) => ({ ...t, blockedBy: [...t.blockedBy].reverse() })).reverse(),
    workers: [...input.workers!].reverse(),
    flows: [...flows].reverse()
  };
  expect(JSON.stringify(buildFloor(reversed))).toBe(JSON.stringify(buildFloor({ ...input, flows })));
});

test("no title, body or person's name reaches the snapshot", () => {
  const secret = "Zelda Quux";
  // Everything a Tomrade item carries, and the same leak tried on each other input.
  const leak = { title: secret, body: secret, updatedBy: secret, labels: [secret], fields: { owner: secret }, assignee: { name: secret } };
  const full = {
    ...input,
    ...leak,
    tickets: input.tickets.map((t) => ({ ...t, ...leak })),
    workers: input.workers!.map((w) => ({ ...w, ...leak })),
    flows: input.flows!.map((f) => ({ ...f, ...leak })),
    desk: { ...input.desk!, ...leak }
  };
  expect(buildFloor(full)).toStrictEqual(golden);

  // Prose in a field the contract does name is refused, not written.
  const worker = input.workers![0];
  expect(() => buildFloor({ ...input, project: secret })).toThrow();
  expect(() => buildFloor({ ...input, tickets: [ticket(1, "todo", 1, { key: secret })] })).toThrow();
  expect(() => buildFloor({ ...input, workers: [{ ...worker, id: secret }] })).toThrow();
  expect(() => buildFloor({ ...input, workers: [{ ...worker, engine: secret }] })).toThrow();
});

test("the schema refuses another version and a missing station, and ignores unknown fields", () => {
  expect(floorSnapshotSchema.safeParse({ ...golden, v: 2 }).success).toBe(false);
  expect(floorSnapshotSchema.safeParse({ ...golden, stations: golden.stations.slice(1) }).success).toBe(false);
  expect(floorSnapshotSchema.parse({ ...golden, later: true })).toStrictEqual(golden);
});
