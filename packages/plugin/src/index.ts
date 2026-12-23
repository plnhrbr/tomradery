import {
  countOpen,
  deskQueue,
  FORGET_AFTER,
  formatWait,
  hearSession,
  sessionWorker,
  waitingSince,
  waitsOnPerson,
  type FloorTicket,
  type Session
} from "@tomradery/core";
import { z } from "zod";
import { definePlugin, defineTool, requireProjectId, type Item } from "@tomradex/plugin-sdk";
import { writeFloorFiles } from "./floor-file";
import { trackMoves } from "./moves";

/**
 * Tomradery. Every call to ctx returns a Promise; every id you register starts
 * with "tomradery" — the namespace Tomrade gives this plugin.
 */
export default definePlugin({
  inject: ["items", "tools", "contributions", "agent", "db", "oplog", "projects", "settings"],
  async apply(ctx) {
    // The live workers, by Tomrade's session id, which stays in here. Memory only: a restart starts empty.
    const workers = new Map<string, { id: string; projectId: string; session: Session }>();
    let seen = 0;
    const workersOf = (projectId: string, items: FloorTicket[]) => {
      const tickets = new Map(items.map((i) => [i.key, i]));
      const now = Date.now();
      return [...workers.values()]
        .filter((w) => w.projectId === projectId)
        .map((w) => sessionWorker(w.id, w.session, tickets.get(w.session.ticket ?? ""), now))
        .filter((w) => w !== null);
    };

    /** The tickets, each one that waits on a person with the time its wait began, from its own history. */
    const timeWaits = <T extends FloorTicket>(projectId: string, tickets: T[]): Promise<T[]> =>
      Promise.all(
        tickets.map(async (ticket) => {
          if (!waitsOnPerson(ticket)) return ticket;
          const history = await ctx.oplog.history(projectId, "item", ticket.id, 200);
          // Tomrade types `after` as unknown; for an item's own history it is the item.
          return { ...ticket, waitingSince: waitingSince(ticket, history as { at: number; after: Item | null }[]) };
        })
      );

    const moves = await trackMoves(ctx);
    const floorChanged = await writeFloorFiles(ctx, async (projectId) => {
      const { tickets, flows } = await moves(projectId);
      return { tickets: await timeWaits(projectId, tickets), workers: workersOf(projectId, tickets), flows };
    });

    await ctx.agent.cliHook({
      // Only listens: it returns nothing, and takes nothing from the call but these fields.
      handle: ({ event, agent, projectId, sessionId, ticket }) => {
        const now = Date.now();
        for (const [key, w] of workers) if (now - w.session.heardAt >= FORGET_AFTER) workers.delete(key);
        const known = workers.get(sessionId);
        const session = hearSession(known?.session, { event, engine: agent, ticket }, now);
        if (session) workers.set(sessionId, { id: known?.id ?? `s-${++seen}`, projectId, session });
        // Most hooks only say the session is still alive.
        if (session?.since !== known?.session.since || session?.ticket !== known?.session.ticket) floorChanged(projectId);
      }
    });

    await ctx.tools.register(
      defineTool({
        name: "tomradery_workers",
        title: "List live workers",
        description:
          "The agent sessions at work in the project now: station, engine, state (working, waiting, stuck or gone), ticket key and since when.",
        input: z.object({ projectId: z.string().optional() }),
        execute: async ({ projectId }, inv) => {
          const pid = requireProjectId("tomradery_workers", projectId, inv);
          return workersOf(pid, await ctx.items.list({ projectId: pid }));
        }
      })
    );

    await ctx.tools.register(
      defineTool({
        name: "tomradery_count_open",
        title: "Count open issues",
        description: "How many issues in the project are not done yet.",
        input: z.object({ projectId: z.string().optional() }),
        execute: async ({ projectId }, inv) => {
          return countOpen(await ctx.items.list({ projectId: requireProjectId("tomradery_count_open", projectId, inv) }));
        }
      })
    );

    await ctx.tools.register(
      defineTool({
        name: "tomradery_flows",
        title: "Count moves between stations",
        description: "How many tickets moved from one station to another in the last 24 hours, per pair of stations. Undone changes do not count.",
        input: z.object({ projectId: z.string().optional() }),
        execute: async ({ projectId }, inv) => (await moves(requireProjectId("tomradery_flows", projectId, inv))).flows
      })
    );

    await ctx.contributions.statusItem({
      id: "tomradery",
      text: async ({ projectId }) => {
        if (!projectId) return null;
        const open = countOpen(await ctx.items.list({ projectId }));
        return open ? `${open} open` : null;
      }
    });

    await ctx.contributions.layout({ id: "tomradery.floor", title: "Floor", icon: "i-stack", module: "dist/layout.js" });

    /** What waits on a person in a project, longest wait first, timed from each ticket's own history. */
    const desk = async (projectId: string) => deskQueue(await timeWaits(projectId, await ctx.items.list({ projectId })));

    await ctx.contributions.statusItem({
      id: "tomradery.desk",
      title: "Waiting on a person, and the longest wait",
      icon: "i-user",
      text: async ({ projectId }) => {
        const waiting = projectId ? await desk(projectId) : [];
        return waiting.length ? `${waiting.length} waiting · ${formatWait(Date.now() - waiting[0].since)}` : null;
      }
    });

    await ctx.contributions.sidebarModule({
      id: "tomradery.desk",
      title: "Decision desk",
      icon: "i-user",
      rows: async ({ projectId }) => {
        const waiting = await desk(projectId);
        if (!waiting.length) return [{ id: "empty", label: "All clear. Nothing is waiting on you." }];
        return waiting.map(({ ticket, since }) => ({
          id: ticket.id,
          label: `${ticket.key} ${ticket.title}`,
          count: formatWait(Date.now() - since),
          // Tomrade 0.34 ignores its own links on a plugin's row; RAD-62 asks it to follow them.
          href: `tomrade://item/${encodeURIComponent(projectId)}/${encodeURIComponent(ticket.key)}`
        }));
      }
    });

    // Tomrade re-reads both after every write; this keeps the waits moving while nothing is written.
    ctx.interval(() => ctx.contributions.refresh(), 60_000);
  }
});
