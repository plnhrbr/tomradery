export { deskQueue, formatWait, waitingSince, waitsOnPerson } from "./desk";
export * from "./floor";

/** How many of these tickets are neither done nor cancelled. */
export function countOpen(tickets: readonly { status: string }[]): number {
  return tickets.filter((t) => t.status !== "done" && t.status !== "cancelled").length;
}
