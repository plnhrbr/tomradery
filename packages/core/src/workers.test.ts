import { expect, test } from "vitest";
import { buildFloor, hearSession, sessionState, sessionWorker, type Session, type SessionEvent } from "./index";

const start = Date.parse("2026-12-23T06:00:00Z");
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Plays hooks given as [minute, event]. */
const play = (hooks: [number, SessionEvent][]) =>
  hooks.reduce<Session | undefined>(
    (s, [minute, event]) => hearSession(s, { event, engine: "pi", ticket: "RAD-1" }, start + minute * MINUTE),
    undefined
  );

// Hooks as [minute, event], the minute to look at, then the expected state and the minute it began.
test.each<[string, [number, SessionEvent][], number, string | null, number?]>([
  ["a started session waits for its first prompt", [[0, "session-start"]], 1, "waiting", 0],
  ["a prompt sets it to work", [[0, "session-start"], [2, "prompt"]], 3, "working", 2],
  ["a first tool use is enough to appear", [[0, "pre-tool"]], 1, "working", 0],
  ["more tools do not restart the clock on its state", [[0, "pre-tool"], [9, "post-tool"]], 10, "working", 0],
  ["a start in mid-turn does not stop the work", [[0, "prompt"], [5, "session-start"]], 6, "working", 0],
  ["not yet stuck just before 15 quiet minutes", [[0, "prompt"]], 14.99, "working", 0],
  ["stuck after 15 quiet minutes", [[0, "prompt"]], 15, "stuck", 15],
  ["the quiet is counted from the last hook", [[0, "prompt"], [10, "pre-tool"]], 24, "working", 0],
  ["a stuck session that speaks is working again", [[0, "prompt"], [20, "post-tool"]], 21, "working", 20],
  ["a stopped session waits", [[0, "prompt"], [3, "stop"]], 4, "waiting", 3],
  ["waiting never turns stuck", [[0, "prompt"], [3, "stop"]], 600, "waiting", 3],
  ["a stuck session that stops is waiting", [[0, "prompt"], [20, "stop"]], 21, "waiting", 20],
  ["an ended session is gone", [[0, "prompt"], [3, "session-end"]], 7.99, "gone", 3],
  ["and leaves after 5 minutes", [[0, "prompt"], [3, "session-end"]], 8, null],
  ["a second end does not keep it longer", [[0, "prompt"], [3, "session-end"], [6, "session-end"]], 8, null],
  ["a late stop does not bring it back", [[0, "prompt"], [3, "session-end"], [4, "stop"]], 5, "gone", 3],
  ["a late tool result does not bring it back", [[0, "prompt"], [3, "session-end"], [4, "post-tool"]], 5, "gone", 3],
  ["nor does one that comes after it left", [[0, "prompt"], [3, "session-end"], [9, "stop"]], 9, null],
  ["a stuck session that starts again waits", [[0, "prompt"], [20, "session-start"]], 21, "waiting", 20],
  ["a session resumed after it left comes back", [[0, "prompt"], [3, "session-end"], [60, "prompt"]], 61, "working", 60],
  ["a resumed session comes back", [[0, "prompt"], [3, "session-end"], [4, "session-start"]], 5, "waiting", 4],
  ["a session that goes on elsewhere comes back", [[0, "prompt"], [3, "session-end"], [4, "pre-tool"]], 5, "working", 4],
  ["the end of an unknown session shows nothing", [[0, "session-end"]], 1, null],
  ["a day of silence drops a stopped session", [[0, "stop"]], DAY / MINUTE, null],
  ["a day of silence drops a stuck session", [[0, "prompt"]], DAY / MINUTE, null]
])("%s", (_name, hooks, at, state, since) => {
  const session = play(hooks);
  const shown = session ? sessionState(session, start + at * MINUTE) : null;
  expect(shown).toEqual(state === null ? null : { state, since: start + since! * MINUTE });
});

test.each([
  ["backlog", {}, "intake", "RAD-1"],
  ["todo", {}, "ready", "RAD-1"],
  ["doing", {}, "build", "RAD-1"],
  ["verifying", {}, "review", "RAD-1"],
  ["done", {}, "ship", "RAD-1"],
  ["done", { updatedAt: start - DAY }, "intake", null],
  ["doing", { kind: "epic" }, "intake", null],
  ["cancelled", {}, "intake", null]
])("a worker whose ticket is %s %o stands at %s", (status, rest, station, item) => {
  const ticket = { id: "id-1", key: "RAD-1", kind: "ticket", status, updatedAt: start, labels: [], blockedBy: [], ...rest };
  expect(sessionWorker("s-1", play([[0, "prompt"]])!, ticket, start)).toEqual({
    id: "s-1",
    station,
    engine: "pi",
    state: "working",
    item,
    since: "2026-12-23T06:00:00Z"
  });
});

test("a worker follows its session to another ticket", () => {
  const next = hearSession(play([[0, "prompt"]]), { event: "pre-tool", engine: "pi", ticket: "RAD-2" }, start + MINUTE);
  expect(next).toMatchObject({ ticket: "RAD-2", state: "working", since: start });
});

test("the snapshot takes a worker whose agent comes from a plugin", () => {
  const session = hearSession(undefined, { event: "prompt", engine: "acme.agent", ticket: null }, start)!;
  const worker = sessionWorker("s-1", session, undefined, start)!;
  expect(buildFloor({ project: "RAD", tickets: [], workers: [worker], now: start }).workers).toEqual([worker]);
});
