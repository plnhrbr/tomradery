import { expect, test } from "vitest";
import { buildFloor, countMoves, statusChanges, type FloorTicket, type HistoryEntry } from "./index";

const now = Date.parse("2026-12-23T06:30:00Z");
const HOUR = 60 * 60 * 1000;

/** A ticket's history, newest first as Tomrade hands it out: each step is [hours ago, status]. */
const history = (...steps: [number, string][]): HistoryEntry[] =>
  steps
    .map(([hoursAgo, status], i) => ({
      entityId: "id-1",
      op: i ? "update" : "create",
      at: now - hoursAgo * HOUR,
      after: { version: i + 1 },
      patch: { status }
    }))
    .reverse();

const ticket = (status: string, version: number, rest: Partial<FloorTicket> = {}) => ({
  id: "id-1",
  key: "RAD-1",
  kind: "ticket",
  status,
  version,
  updatedAt: now,
  labels: [], blockedBy: [],
  ...rest
});

/** The flows as "from>to count", and the ticket's `since` in hours ago. */
const count = (t: ReturnType<typeof ticket>, entries: HistoryEntry[]) => {
  const { flows, tickets } = countMoves([t], statusChanges(entries), now);
  const since = tickets[0].since;
  return [flows.map((f) => `${f.from}>${f.to} ${f.moved24h}`).join(), since === undefined ? null : (now - since) / HOUR];
};

test("counts moves per pair of stations, and since when a ticket is where it is", () => {
  expect(count(ticket("verifying", 3), history([9, "todo"], [5, "doing"], [2, "verifying"]))).toEqual(["ready>build 1,build>review 1", 2]);
});

test("counts every repeat of a move", () => {
  const back = history([9, "doing"], [8, "verifying"], [7, "doing"], [6, "verifying"], [5, "doing"]);
  expect(count(ticket("doing", 5), back)).toEqual(["build>review 2,review>build 2", 5]);
});

test("an undone change is no move, and gives the ticket its old since back", () => {
  const all = history([9, "todo"], [5, "doing"], [2, "todo"]);
  // The undo has put the ticket's version back, and nothing told us to read the history again.
  expect(count(ticket("doing", 2), all)).toEqual(["ready>build 1", 5]);
  // Two undos end on the status the ticket had after its last change.
  expect(count(ticket("todo", 1), all)).toEqual(["", 9]);
});

test("a later change left in the history by the undo of an older one is no move", () => {
  const [verifying, , todo] = history([9, "todo"], [5, "doing"], [4, "verifying"]);
  const edit = { ...verifying, at: now - HOUR, after: { version: 2 }, patch: { title: "Later" } };
  // Edited three times since, so the ticket is past the version of the change that no longer holds.
  expect(count(ticket("todo", 4), [edit, verifying, todo])).toEqual(["", 9]);
});

test("a move leaves the count after 24 hours, in whole seconds like Ship", () => {
  const moved = (ago: number, at = now) => {
    const changes = [
      { item: "id-1", at: at - 90 * HOUR, version: 1, status: "verifying" },
      { item: "id-1", at: at - ago, version: 2, status: "done" }
    ];
    const { flows, tickets } = countMoves([ticket("done", 2)], changes, at);
    const floor = buildFloor({ project: "RAD", tickets, flows, now: at });
    return [floor.flows, floor.items.length];
  };
  expect(moved(24 * HOUR - 1000)).toEqual([[{ from: "review", to: "ship", moved24h: 1 }], 1]);
  expect(moved(24 * HOUR)).toEqual([[], 0]);
  expect(moved(24 * HOUR - 1, now + 500)).toEqual([[], 0]);
});

test("a move needs a station at both ends, and epics have none", () => {
  const steps = history([9, "todo"], [8, "cancelled"], [7, "todo"]);
  expect(count(ticket("todo", 3), steps)).toEqual(["", 7]);
  expect(count(ticket("doing", 2, { kind: "epic" }), history([9, "todo"], [8, "doing"]))[0]).toBe("");
});

test("a change from another machine counts; what a sync decided does not", () => {
  const foreign = { entityId: "id-1", op: "update", at: now - 3 * HOUR, after: null, patch: { status: "doing" } };
  const merge = { ...foreign, op: "merge", at: now - 2 * HOUR, patch: { status: "done" } };
  expect(count(ticket("doing", 2), [merge, foreign, ...history([9, "todo"])])).toEqual(["ready>build 1", 3]);
});

test("a ticket whose last change is not known keeps no since", () => {
  expect(count(ticket("doing", 7), [])).toEqual(["", null]);
  expect(count(ticket("doing", 7), history([9, "todo"]))).toEqual(["", null]);
});
