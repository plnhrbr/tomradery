import { iso, stationOf, type FloorTicket, type FloorWorker } from "./floor";

const MINUTE = 60 * 1000;
const STUCK_AFTER = 15 * MINUTE;
const GONE_FOR = 5 * MINUTE;
/** A session silent for a day is dropped, whether it ended or died without saying so. */
export const FORGET_AFTER = 24 * 60 * MINUTE;

/** What an agent's hook says happened, in Tomrade's names. */
export type SessionEvent = "session-start" | "prompt" | "pre-tool" | "post-tool" | "stop" | "session-end";

/** All that is kept of a session. Times are epoch milliseconds. */
export interface Session {
  engine: string;
  /** The key of the ticket it works on. */
  ticket: string | null;
  state: "working" | "waiting" | "gone";
  /** When it entered `state`. */
  since: number;
  /** When it last gave a sign of life. */
  heardAt: number;
}

/** What a session shows at `now`, or null once it has left the floor. */
export function sessionState(session: Session, now: number): Pick<FloorWorker, "state"> & { since: number } | null {
  const { state, since, heardAt } = session;
  if (state === "gone") return now - since < GONE_FOR ? { state, since } : null;
  if (now - heardAt >= FORGET_AFTER) return null;
  // Only work goes stuck: a session that stopped may wait for its person as long as it takes.
  if (state === "working" && now - heardAt >= STUCK_AFTER) return { state: "stuck", since: heardAt + STUCK_AFTER };
  return { state, since };
}

/** The session after one hook; undefined when the hook is no reason to put it on the floor. */
export function hearSession(
  session: Session | undefined,
  heard: { event: SessionEvent; engine: string; ticket: string | null },
  now: number
): Session | undefined {
  const { event, engine, ticket } = heard;
  // The last words of an ended session can arrive after its end; they do not bring it back.
  if (session?.state === "gone" && (event === "post-tool" || event === "stop" || event === "session-end")) return session;
  const shown = session && sessionState(session, now);
  if (!shown && event === "session-end") return undefined;

  let state: Session["state"] = "working";
  if (event === "session-end") state = "gone";
  else if (event === "stop") state = "waiting";
  // A new session waits for its first prompt. Agents also report a start in mid-turn, after compacting.
  // A stuck one that starts most likely crashed and was resumed, so it waits too.
  else if (event === "session-start" && shown?.state !== "working") state = "waiting";

  return { engine, ticket, state, since: shown?.state === state ? shown.since : now, heardAt: now };
}

/** The session as the floor snapshot lists it, standing where its ticket is; null once it has left the floor. */
export function sessionWorker(id: string, session: Session, ticket: FloorTicket | undefined, now: number): FloorWorker | null {
  const shown = sessionState(session, now);
  if (!shown) return null;
  const station = ticket && stationOf(ticket, now);
  return {
    id,
    // Without a ticket on the floor, a worker stands where work comes in.
    station: station ?? "intake",
    // The snapshot takes letters, digits, "_" and "-"; a plugin's agent id may hold more.
    engine: session.engine.replace(/[^\w-]/g, "-"),
    state: shown.state,
    item: station ? session.ticket : null,
    since: iso(shown.since)
  };
}
