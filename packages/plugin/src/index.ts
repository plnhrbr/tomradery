import {
  buildFloor,
  countDecisions,
  countOpen,
  dayIn,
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
import { definePlugin, defineTool, requireProjectId, type Item, type SurfaceHandle } from "@tomradex/plugin-sdk";
import { writeFloorFiles } from "./floor-file";
import { trackMoves } from "./moves";
import type { WindowState } from "./window";

const BUDGET = "tomradery.desk";

/**
 * Tomradery. Every call to ctx returns a Promise; every id you register starts
 * with "tomradery" — the namespace Tomrade gives this plugin.
 */
export default definePlugin({
  inject: ["items", "tools", "contributions", "agent", "db", "oplog", "projects", "settings", "surfaces"],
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

    await ctx.settings.register({
      id: BUDGET,
      title: "Tomradery decision desk",
      description:
        "How many decisions a day should ask of you, and when. The desk counts a project's decisions, never who made them. The hours are only kept here for now: nothing is held back while the desk is closed.",
      schema: z.object({
        dailyBudget: z.int().min(0).max(1000).meta({ title: "Decisions a day" }),
        opens: z.iso.time({ precision: -1 }).meta({ title: "Desk opens", description: "24-hour time, such as 09:00, in this computer's time zone" }),
        closes: z.iso.time({ precision: -1 }).meta({ title: "Desk closes", description: "Earlier than the opening time means the next day" })
      }),
      defaults: { dailyBudget: 8, opens: "09:00", closes: "17:00" }
    });

    /** Today's decisions and their budget. Counted from Tomrade's history each time, so there is nothing to keep or reset. */
    const decided = async (projectId: string, tickets: Item[]) => {
      const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
      const now = Date.now();
      const day = dayIn(timeZone);
      // ponytail: reads every ticket touched today, 200 changes deep; keep a table like moves.ts if a busy day makes that slow.
      const touched = await Promise.all(
        tickets
          .filter((t) => day(t.updatedAt) === day(now))
          .map(async ({ id, kind, version }) => ({ kind, version, history: await ctx.oplog.history(projectId, "item", id, 200) }))
      );
      const { dailyBudget } = await ctx.settings.get<{ dailyBudget: number }>(BUDGET);
      return { decidedToday: countDecisions(touched, now, timeZone), budget: dailyBudget };
    };

    const moves = await trackMoves(ctx);
    const floorChanged = await writeFloorFiles(ctx, async (projectId) => {
      const { tickets, flows } = await moves(projectId);
      return {
        tickets: await timeWaits(projectId, tickets),
        workers: workersOf(projectId, tickets),
        flows,
        desk: await decided(projectId, tickets)
      };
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

    const windowState = async (projectId: string): Promise<WindowState> => {
      // Not `timeWaits`: it reads each waiting ticket's history, and the drawing does not say since when they wait.
      const { tickets } = await moves(projectId);
      const snapshot = buildFloor({
        // Without tickets there is no key to read the prefix from, and the drawing does not show it.
        project: tickets[0]?.key.split("-")[0] ?? "none",
        tickets,
        workers: workersOf(projectId, tickets),
        now: Date.now()
      });
      const titles = new Map(tickets.map((i) => [i.key, i.title]));
      return { snapshot, titles: Object.fromEntries(snapshot.items.map(({ key }) => [key, titles.get(key)!])) };
    };
    // The snapshot's own time moves on every second; that alone is no change.
    const compared = ({ snapshot, titles }: WindowState) => JSON.stringify([{ ...snapshot, at: null }, titles]);

    let floor: { projectId: string; handle: SurfaceHandle } | undefined;
    const openFloor = async (projectId: string) => {
      // The SDK cannot focus a window (RAD-69). Closed and opened again, it comes to the front where it was,
      // showing the project the command came from.
      await floor?.handle.close();
      const initialState = await windowState(projectId);
      let sent = compared(initialState);
      let open = true;
      // ponytail: reads every ticket each second while the window is open; hear writes and hooks instead if that gets slow.
      const stop = ctx.interval(async () => {
        const state = await windowState(projectId);
        const next = compared(state);
        if (!open || !floor || next === sent) return;
        // The whole state, not `post`: Tomrade gives it again to a page it had to reload.
        await floor.handle.setState(state);
        sent = next;
      }, 1000);
      const closed = () => {
        open = false;
        floor = undefined;
        stop();
      };
      try {
        const handle = await ctx.surfaces.open({
          id: "tomradery.window",
          title: "Floor",
          kind: "window",
          document: "dist/static/window.html",
          width: 1240,
          height: 320,
          minWidth: 480,
          minHeight: 240,
          initialState,
          onClose: closed
        });
        if (open) floor = { projectId, handle };
      } catch (error) {
        closed();
        throw error;
      }
    };
    ctx.on("project.closed", async (id) => {
      if (floor?.projectId === id) await floor.handle.close();
    });

    // One at a time, so running the command twice in a row cannot open two.
    let opening = Promise.resolve();
    await ctx.contributions.command({
      id: "tomradery.window",
      title: "Open the floor in a window",
      run: async ({ projectId }) => {
        if (!projectId) return { toast: "Open a project first; the floor shows one project." };
        const turn = opening.then(() => openFloor(projectId));
        opening = turn.catch(() => {});
        await turn;
      }
    });

    /** What waits on a person in a project, longest wait first, timed from each ticket's own history. */
    const desk = async (projectId: string, tickets: Item[]) => deskQueue(await timeWaits(projectId, tickets));

    await ctx.contributions.statusItem({
      id: "tomradery.desk",
      title: "Waiting on a person, and the longest wait",
      icon: "i-user",
      text: async ({ projectId }) => {
        const waiting = projectId ? await desk(projectId, await ctx.items.list({ projectId })) : [];
        return waiting.length ? `${waiting.length} waiting · ${formatWait(Date.now() - waiting[0].since)}` : null;
      }
    });

    await ctx.contributions.sidebarModule({
      id: "tomradery.desk",
      title: "Decision desk",
      icon: "i-user",
      rows: async ({ projectId }) => {
        const tickets = await ctx.items.list({ projectId });
        const waiting = await desk(projectId, tickets);
        const { decidedToday, budget } = await decided(projectId, tickets);
        const today = { id: "today", label: "Decisions today", count: `${decidedToday} of ${budget}` };
        if (!waiting.length) return [today, { id: "empty", label: "All clear. Nothing is waiting on you." }];
        return [
          today,
          ...waiting.map(({ ticket, since }) => ({
            id: ticket.id,
            label: `${ticket.key} ${ticket.title}`,
            count: formatWait(Date.now() - since),
            // Tomrade 0.34 ignores its own links on a plugin's row; RAD-62 asks it to follow them.
            href: `tomrade://item/${encodeURIComponent(projectId)}/${encodeURIComponent(ticket.key)}`
          }))
        ];
      }
    });

    ctx.on("settings.changed", () => ctx.contributions.refresh());
    // Tomrade re-reads both after every write; this keeps the waits moving, and ends the day, while nothing is written.
    ctx.interval(() => ctx.contributions.refresh(), 60_000);
  }
});
