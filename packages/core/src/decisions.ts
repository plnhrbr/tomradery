import { isOpen, NEEDS_PERSON } from "./desk";
import { standing, type HistoryEntry } from "./moves";

/** A history entry with who wrote it: "human" for a person, whoever that is. Tomrade's own entries fit as they are. */
export interface AuthoredEntry extends HistoryEntry {
  by: string;
  /** The ticket before the change; null when another machine made it. */
  before: unknown;
}

interface Wait {
  status?: string;
  labels?: readonly string[] | null;
}

// On a closed ticket the label asks nothing, as on the desk.
const flagged = (t: Wait) => isOpen(t) && (t.labels?.includes(NEEDS_PERSON) ?? false);
const leaves = (from: Wait, to: Wait) => (from.status === "verifying" && to.status !== "verifying") || (flagged(from) && !flagged(to));

/** The calendar day of a moment in a time zone, to compare with another. */
export function dayIn(timeZone: string): (at: number) => string {
  const format = new Intl.DateTimeFormat("en", { timeZone });
  return (at) => format.format(at);
}

/** When each decision that still stands was made on one ticket. */
function decisions(version: number, history: readonly AuthoredEntry[]): number[] {
  const made: { at: number; from: Wait }[] = [];
  let ticket: Wait = {};
  for (const { by, at, before, patch } of [...standing(history, version)].reverse()) {
    const from: Wait = { ...ticket, ...(before as Wait | null) };
    ticket = { ...from, ...patch };
    if (by !== "human") continue;
    const last = made.at(-1)?.from;
    if (leaves(from, ticket)) made.push({ at, from });
    // Put back by hand to how it stood before the decision: that takes it back too.
    else if (last && leaves(ticket, from) && ticket.status === last.status && flagged(ticket) === flagged(last)) made.pop();
  }
  return made.map((d) => d.at);
}

/**
 * How many decisions people made on these tickets since midnight in `timeZone`. A decision is one change by a
 * person that takes a ticket out of Verifying, or removes `needs-person` or closes the ticket that carries it.
 * An undone one does not count.
 * Each ticket comes with its history, newest first.
 */
export function countDecisions(
  tickets: readonly { kind: string; version: number; history: readonly AuthoredEntry[] }[],
  now: number,
  timeZone: string
): number {
  const day = dayIn(timeZone);
  const today = day(now);
  return tickets
    .filter((t) => t.kind !== "epic")
    .flatMap((t) => decisions(t.version, t.history))
    .filter((at) => day(at) === today).length;
}
