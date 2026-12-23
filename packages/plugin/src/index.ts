import { countOpen, deskQueue, formatWait, waitingSince, waitsOnPerson } from "@tomradery/core";
import { z } from "zod";
import { definePlugin, defineTool, requireProjectId, type Item } from "@tomradex/plugin-sdk";

/**
 * Tomradery. Every call to ctx returns a Promise; every id you register starts
 * with "tomradery" — the namespace Tomrade gives this plugin.
 */
export default definePlugin({
  inject: ["items", "tools", "contributions", "oplog"],
  async apply(ctx) {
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

    await ctx.contributions.statusItem({
      id: "tomradery",
      text: async ({ projectId }) => {
        if (!projectId) return null;
        const open = countOpen(await ctx.items.list({ projectId }));
        return open ? `${open} open` : null;
      }
    });

    /** What waits on a person in a project, longest wait first, timed from each ticket's own history. */
    const desk = async (projectId: string) => {
      const waiting = (await ctx.items.list({ projectId })).filter(waitsOnPerson);
      return deskQueue(
        await Promise.all(
          waiting.map(async (item) => {
            const history = await ctx.oplog.history(projectId, "item", item.id, 200);
            // Tomrade types `after` as unknown; for an item's own history it is the item.
            return { ...item, waitingSince: waitingSince(item, history as { at: number; after: Item | null }[]) };
          })
        )
      );
    };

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
