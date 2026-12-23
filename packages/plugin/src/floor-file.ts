import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildFloor, type FloorInput } from "@tomradery/core";
import { z } from "zod";
import type { PluginContext } from "@tomradex/plugin-sdk";

const SECTION = "tomradery.floor_file";
/** Contracts/floor-snapshot-v1.md: at most one write a second, and one at least every 20 seconds, less room for a late timer. */
const PAUSE = 1_000;
const HEARTBEAT = 18_000;

interface FloorFile {
  keyPrefix: string;
  path: string;
  changed: boolean;
  /** When the last try ended. */
  triedAt: number;
  failing: boolean;
}

/**
 * Keeps a floor snapshot file for each project switched on in Settings, for windows outside Tomrade.
 * `read` gives what is on a project's floor; what it leaves out is written as empty.
 * Ticket changes are noticed here; call the function it returns when something else on a project's floor changed.
 */
export async function writeFloorFiles(
  ctx: PluginContext,
  read: (projectId: string) => Promise<Omit<FloorInput, "project" | "now">>
): Promise<(projectId: string) => void> {
  const dir = path.join(ctx.dataDir ?? "", "floor");
  // By id: two projects may share a key prefix.
  const pathOf = (projectId: string) => path.join(dir, `${encodeURIComponent(projectId)}.json`);

  // ponytail: the card is fixed once registered, so a new project gets its box when the plugin next loads.
  const projects = (await ctx.projects.list()).filter((p) => !p.archived);
  await ctx.settings.register<Record<string, boolean>>({
    id: SECTION,
    title: "Tomradery floor file",
    description:
      "Lets other windows, such as Factorio, draw a project's floor from a file on this computer. The file holds ticket keys, counts, states and times, never titles or names. A new project shows here after Tomrade restarts.",
    schema: z.object(
      Object.fromEntries(
        projects.map((p) => [p.id, z.boolean().default(false).meta({ title: `${p.name} (${p.keyPrefix})`, description: pathOf(p.id) })])
      )
    ),
    defaults: Object.fromEntries(projects.map((p) => [p.id, false]))
  });
  const on = new Map<string, FloorFile>();
  const changed = (projectId: string) => {
    const file = on.get(projectId);
    if (file) file.changed = true;
  };
  if (!ctx.dataDir) return changed;

  const remove = (target: string) => {
    try {
      rmSync(target, { recursive: true, force: true });
    } catch (error) {
      ctx.logger.warn(`could not remove ${target}:`, error);
    }
  };
  // A crash leaves files behind, and nothing else lives in this folder.
  remove(dir);
  ctx.effect(() => () => {
    on.clear();
    remove(dir);
  });

  let reads = 0;
  const readSettings = async () => {
    const mine = ++reads;
    const wanted = await ctx.settings.get<Record<string, unknown>>(SECTION);
    // A later read has the newer answer.
    if (mine !== reads) return;
    for (const { id, keyPrefix } of projects) {
      if (wanted[id] !== true) {
        if (on.delete(id)) remove(pathOf(id));
      } else if (!on.has(id)) {
        on.set(id, { keyPrefix, path: pathOf(id), changed: true, triedAt: 0, failing: false });
      }
    }
  };

  const write = async (projectId: string, file: FloorFile) => {
    file.changed = false;
    try {
      const floor = await read(projectId);
      // Switched off or unloaded while reading. From here on nothing waits, so that cannot happen again before the rename.
      if (on.get(projectId) !== file) return;
      const text = JSON.stringify(buildFloor({ ...floor, project: file.keyPrefix, now: Date.now() }));
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${file.path}.tmp`, text);
      renameSync(`${file.path}.tmp`, file.path);
      file.failing = false;
    } catch (error) {
      // Once, until a write succeeds again.
      if (!file.failing) ctx.logger.warn(`could not write ${file.path}:`, error);
      file.failing = true;
    } finally {
      file.triedAt = Date.now();
    }
  };

  let busy = false;
  const writeDue = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const [projectId, file] of on) {
        // Absolute, so a clock set back does not stop the writing.
        const age = Math.abs(Date.now() - file.triedAt);
        if (age >= (file.changed ? PAUSE : HEARTBEAT)) await write(projectId, file);
      }
    } finally {
      busy = false;
    }
  };

  ctx.on("settings.changed", readSettings);
  ctx.on("write", ({ projectId }) => changed(projectId));
  await readSettings();
  ctx.interval(writeDue, PAUSE);
  return changed;
}
