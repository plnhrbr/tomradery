import type { FloorTicket } from "./floor";

/** The label that asks for a person. */
export const NEEDS_PERSON = "needs-person";

export const isOpen = (t: { status?: string }) => t.status !== "done" && t.status !== "cancelled";

/** A ticket waits on a person when it is Verifying, or is open and labelled `needs-person`. Epics never do. */
export function waitsOnPerson(t: Partial<Pick<FloorTicket, "kind" | "status" | "labels">> | null): boolean {
  if (!t || t.kind === "epic" || !isOpen(t)) return false;
  return t.status === "verifying" || (t.labels?.includes(NEEDS_PERSON) ?? false);
}

/**
 * When the ticket's current wait began. `history` is its changes, newest first, each with the ticket as it was
 * afterwards. A history that is cut short gives the oldest moment it can vouch for.
 */
export function waitingSince(
  ticket: Pick<FloorTicket, "updatedAt">,
  history: readonly { at: number; after: Parameters<typeof waitsOnPerson>[0] }[]
): number {
  const before = history.findIndex((change) => !waitsOnPerson(change.after));
  const wait = before === -1 ? history : history.slice(0, before);
  return wait.at(-1)?.at ?? ticket.updatedAt;
}

/** Everything that waits on a person, longest wait first. */
export function deskQueue<T extends FloorTicket>(tickets: readonly T[]): { ticket: T; since: number }[] {
  return tickets
    .filter(waitsOnPerson)
    .map((ticket) => ({ ticket, since: ticket.waitingSince ?? ticket.updatedAt }))
    .sort((a, b) => a.since - b.since || (a.ticket.key < b.ticket.key ? -1 : 1));
}

/** A wait in its largest whole unit: "12m", "5h", "3d". */
export function formatWait(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}
