import { expect, test } from "vitest";
import { countDecisions, type AuthoredEntry } from "./index";

const now = Date.parse("2026-12-23T12:00:00Z");
const HOUR = 60 * 60 * 1000;
type Change = { status?: string; labels?: string[] };

/** A ticket that began in Verifying two days ago, and what was written since. `foreign` writes come from another machine, without snapshots. */
function ticket(start: Change = { status: "verifying" }) {
  let current = { status: "doing", labels: [] as string[], ...start, version: 1 };
  const t = {
    kind: "ticket",
    version: 1,
    history: [{ entityId: "a", op: "create", by: "human", at: now - 48 * HOUR, before: null, after: current, patch: current }] as AuthoredEntry[],
    write(patch: Change & { title?: string }, at: number | string = now, by = "human", foreign = false) {
      const before = current;
      current = { ...before, ...patch, version: before.version + 1 };
      const time = typeof at === "string" ? Date.parse(at) : at;
      const snapshots = foreign ? { before: null, after: null } : { before, after: current };
      t.history = [{ entityId: "a", op: "update", by, at: time, patch, ...snapshots }, ...t.history];
      t.version = current.version;
      return t;
    }
  };
  return t;
}
const count = (t: ReturnType<typeof ticket>, at = now, zone = "UTC") => countDecisions([t], at, zone);

test("a decision is a person's change out of Verifying, or one that removes the label", () => {
  for (const status of ["done", "doing", "cancelled"]) expect(count(ticket().write({ status }))).toBe(1);
  const asked = { status: "todo", labels: ["ui", "needs-person"] };
  expect(count(ticket(asked).write({ labels: ["ui"] }))).toBe(1);
  // Closing it answers the question; clearing the label afterwards is not another decision.
  expect(count(ticket(asked).write({ status: "done" }))).toBe(1);
  expect(count(ticket(asked).write({ status: "done" }).write({ labels: [] }))).toBe(1);
  // One change that does both is one decision.
  expect(count(ticket({ ...asked, status: "verifying" }).write({ status: "done", labels: [] }))).toBe(1);
  // Two decisions on one ticket: sent back, then accepted.
  const twice = ticket().write({ status: "doing" }).write({ status: "verifying" }, now, "ai:claude-code").write({ status: "done" });
  expect(count(twice)).toBe(2);
  expect(countDecisions([twice, ticket().write({ status: "done" })], now, "UTC")).toBe(3);
});

test("nothing else is one", () => {
  for (const by of ["ai:claude-code", "sync:git"]) expect(count(ticket().write({ status: "done" }, now, by))).toBe(0);
  expect(count(ticket())).toBe(0);
  expect(count(ticket().write({ title: "Edited while it waits" }))).toBe(0);
  expect(count(ticket({ status: "doing" }).write({ status: "done" }))).toBe(0);
  expect(count(ticket({ status: "done", labels: ["needs-person"] }).write({ labels: [] }))).toBe(0);
  expect(count(ticket({ labels: ["ui", "needs-person"] }).write({ labels: ["needs-person"] }))).toBe(0);
  expect(countDecisions([{ ...ticket().write({ status: "done" }), kind: "epic" }], now, "UTC")).toBe(0);
});

test("undoing a decision takes it back", () => {
  // Tomrade drops the entry and restores the ticket.
  const t = ticket().write({ status: "done" });
  expect(count({ ...t, version: 1, history: t.history.slice(1) })).toBe(0);
  // Undoing an older change leaves the later ones in the history, above the ticket's version.
  const older = ticket().write({ title: "New" }).write({ status: "done" });
  expect(count({ ...older, version: 1, history: [older.history[0], older.history[2]] })).toBe(0);
  // Redone or decided again, it counts once.
  expect(count(t)).toBe(1);
});

test("putting a ticket back by hand takes its decision back", () => {
  expect(count(ticket().write({ status: "done" }).write({ status: "verifying" }))).toBe(0);
  expect(count(ticket().write({ status: "done" }).write({ status: "verifying" }).write({ status: "done" }))).toBe(1);
  const asked = { status: "todo", labels: ["needs-person"] };
  expect(count(ticket(asked).write({ labels: [] }).write({ labels: ["needs-person"] }))).toBe(0);
  // An agent asking again, or a new question about an accepted ticket, does not.
  expect(count(ticket().write({ status: "done" }).write({ status: "verifying" }, now, "ai:claude-code").write({ title: "x" }))).toBe(1);
  expect(count(ticket().write({ status: "doing" }).write({ labels: ["needs-person"] }))).toBe(1);
  // Yesterday's decision, taken back today, does not cost today one.
  const yesterday = ticket().write({ status: "done" }, now - 24 * HOUR).write({ status: "verifying" });
  expect(countDecisions([yesterday, ticket().write({ status: "done" })], now, "UTC")).toBe(1);
});

test("the count starts again at midnight", () => {
  const t = ticket().write({ status: "doing" }, "2026-12-22T23:59:59.999Z").write({ status: "verifying" }, now, "ai:pi");
  t.write({ status: "done" }, "2026-12-23T00:00:00Z");
  expect(count(t, Date.parse("2026-12-22T23:59:59.999Z"))).toBe(1);
  expect(count(t, Date.parse("2026-12-23T00:00:00Z"))).toBe(1);
  expect(count(t, Date.parse("2026-12-23T23:59:59Z"))).toBe(1);
  expect(count(t, Date.parse("2026-12-24T00:00:00Z"))).toBe(0);
});

test("midnight is the person's own", () => {
  const t = ticket().write({ status: "done" }, "2026-12-23T04:30:00Z");
  const noonUtc = Date.parse("2026-12-23T12:00:00Z");
  expect(count(t, noonUtc, "UTC")).toBe(1);
  expect(count(t, noonUtc, "America/New_York")).toBe(0); // 23:30 the evening before
  expect(count(t, noonUtc, "Asia/Kolkata")).toBe(1); // 10:00
  expect(count(t, Date.parse("2026-12-23T19:00:00Z"), "Asia/Kolkata")).toBe(0); // 00:30 the next day
  // The clocks went back on this day, so it lasted 25 hours.
  const long = ticket().write({ status: "done" }, "2026-11-01T04:00:00Z");
  expect(count(long, Date.parse("2026-11-02T04:59:00Z"), "America/New_York")).toBe(1);
  expect(count(long, Date.parse("2026-11-02T05:00:00Z"), "America/New_York")).toBe(0);
});

test("changes synced from another machine count, though they carry no snapshots", () => {
  expect(count(ticket().write({ status: "done" }, now, "human", true))).toBe(1);
  const both = ticket({ status: "doing" }).write({ status: "verifying" }, now, "ai:pi", true).write({ status: "done" }, now, "human", true);
  expect(count(both)).toBe(1);
});
