import { expect, test } from "vitest";
import { deskQueue, formatWait, waitingSince, waitsOnPerson, type FloorTicket } from "./index";

const ticket = (n: number, status: string, rest: Partial<FloorTicket> = {}): FloorTicket => ({
  id: `id-${n}`,
  key: `RAD-${n}`,
  kind: "ticket",
  status,
  labels: [],
  updatedAt: 1000,
  blockedBy: [],
  ...rest
});
const needsPerson = { labels: ["review", "needs-person"] };

test("a ticket waits when it is Verifying, or open with the label", () => {
  const all = ["backlog", "todo", "doing", "verifying", "done", "cancelled"];
  expect(all.filter((status) => waitsOnPerson(ticket(1, status)))).toEqual(["verifying"]);
  expect(all.filter((status) => waitsOnPerson(ticket(1, status, needsPerson)))).toEqual(["backlog", "todo", "doing", "verifying"]);
  expect(waitsOnPerson(ticket(1, "verifying", { kind: "epic" }))).toBe(false);
});

test("the longest wait comes first, whatever the order of the input", () => {
  const tickets = [
    ticket(1, "verifying"),
    ticket(2, "todo"),
    ticket(3, "todo", { ...needsPerson, waitingSince: 200 }),
    ticket(4, "verifying", { waitingSince: 500 }),
    ticket(5, "verifying", { waitingSince: 500 })
  ];
  const keys = (list: FloorTicket[]) => deskQueue(list).map((w) => `${w.ticket.key} ${w.since}`);
  expect(keys(tickets)).toEqual(["RAD-3 200", "RAD-4 500", "RAD-5 500", "RAD-1 1000"]);
  expect(keys([...tickets].reverse())).toEqual(keys(tickets));
  expect(deskQueue([])).toEqual([]);
});

test("an edit does not restart the wait, and an earlier wait does not count", () => {
  const verifying = ticket(1, "verifying");
  const history = [
    { at: 900, after: verifying }, // edited while waiting
    { at: 700, after: verifying }, // from label to status: one wait
    { at: 600, after: ticket(1, "doing", needsPerson) },
    { at: 500, after: ticket(1, "doing") },
    { at: 300, after: verifying } // an earlier wait, answered at 500
  ];
  expect(waitingSince(verifying, history)).toBe(600);
  expect(waitingSince(verifying, history.slice(0, 2))).toBe(700);
  expect(waitingSince(verifying, [])).toBe(1000);
  expect(waitingSince(verifying, [{ at: 900, after: null }])).toBe(1000);
});

test("a wait reads in its largest whole unit", () => {
  const minute = 60_000;
  expect([-minute, 0, 59 * minute, 60 * minute, 24 * 60 * minute - 1, 72 * 60 * minute].map(formatWait)).toEqual([
    "0m",
    "0m",
    "59m",
    "1h",
    "23h",
    "3d"
  ]);
});
