# Tomradery

The Tomradery software factory, inside Tomrade. It draws the backlog as a factory floor, also in a window with the live agent sessions, lists what waits on a person and counts the day's decisions, counts the project's open issues, as an agent tool and in the status bar, keeps a live list of the agent sessions at work, counts how many tickets moved between stations, and can write the floor to a file for other windows.

## Floor

A backlog layout beside Board, Table and Graph. It draws the view's tickets at six stations joined by belts. A station's queue backs up along the belt, longest wait first, so a jam takes up room.

A no-entry sign is a blocked ticket, a figure is one waiting on a person, and a figure inside a red disc is both.

It is read-only: click a ticket, or press Enter on it, to open it. Tab moves between stations, the arrow keys along a queue.

It knows only the view's tickets: when the view filters out an open blocker, the ticket it blocks does not look blocked.

## Floor window

Run **Open the floor in a window** from the command palette. The window can be resized and moved to a second screen, and Tomrade remembers where it was. It shows the whole project the command was run in, with a small machine under a station for each worker there:

| Machine | Worker |
|---|---|
| filled, with a play sign | `working` |
| outlined, with a pause sign | `waiting` |
| red, with an exclamation mark | `stuck` |
| empty, with a dashed outline | `gone` |

Point at a machine, or reach it with Tab and the arrow keys, to see the agent, its ticket and since when. A worker without a ticket on the floor stands at Intake. Queues go by when each ticket reached its station.

While the window is open, the plugin looks for changes every second and sends the floor only when it changed. Closing the window stops that.

There is one floor window at a time. A plugin cannot focus its window yet, so running the command again closes it and opens it in the same place, in front, with the project you ran it from. A window in full screen comes back as an ordinary one. Clicking a ticket here does not open it.

## Decision desk

The sidebar lists what waits on a person, longest wait first; the status bar shows how many, and the longest wait. A ticket waits when it is Verifying, or is open and labelled `needs-person`. Editing it does not restart its wait.

Each row links to its ticket, but Tomrade 0.34 does not follow such links yet.

Its first row counts today's decisions against a daily budget, 8 unless you change it in Settings → Tomradery decision desk. The same card holds the hours the desk is open; nothing acts on the hours yet.

A decision is one change by a person that takes a ticket out of Verifying, removes `needs-person`, or closes a ticket that carries it. The count is worked out from Tomrade's history each time, so it survives a restart. It starts again at midnight in this computer's time zone.

- **An undone decision does not count**, whether you use Tomrade's undo or put the ticket back by hand.
- **Only changes Tomrade records as a person's count.** When a merged pull request moves its ticket to Done, Tomrade's git sync writes that change, so it does not count. Neither does a delivery an agent accepts on your word.
- **Each project counts its own decisions**, against the same budget. Epics and deleted tickets do not count.
- **It measures the load, not the person.** Tomrade's history says only that a person made a change, never who. The plugin stores and sends nothing; the floor file, when you switch it on, holds the two numbers.

## Live workers

The plugin listens to the hooks of coding agents and lists their sessions as workers, in the shape of the floor snapshot. Agents read the list with the tool `tomradery_workers`, the floor window draws it, and the floor file includes it; the Floor layout does not draw it yet.

| State | When |
|---|---|
| `working` | the session got a prompt or used a tool |
| `waiting` | it started without a prompt yet, or it stopped |
| `stuck` | it was working and gave no sign of life for 15 minutes |
| `gone` | it ended in the last 5 minutes; after that it leaves the list |

It keeps the agent's name, the ticket's key, the state and its times, plus Tomrade's own ids for the project and session, which it never shows. Worker ids are plain counters (`s-1`). Folders, prompts, tool names, inputs and outputs are neither kept nor logged. The list lives in memory, so it is empty after Tomrade restarts, and a session comes back with its next hook.

Know its limits:

- **It only listens.** It never answers a hook, so it cannot stop or steer an agent. In a repository you connected to Tomrade, as opposed to a session Tomrade started, hooks may be heard only anyway.
- **Hooks differ by agent.** `CLI_HOOK_COVERAGE` in `@tomradex/plugin-sdk` lists which agents Tomrade hears for each event. Gemini CLI is heard only in sessions Tomrade starts, and Antigravity not at all, so its sessions never show.
- **Quiet is not always stuck.** One tool that runs for more than 15 minutes looks stuck until it returns.
- **A permission prompt has no hook here.** A session waiting for you to allow a tool looks `working`, then `stuck`.
- **A crash has no hook either.** Such a session stays `stuck` or `waiting` until it has been silent for a day, then it is dropped.

## Moves between stations

The plugin counts how many tickets moved from one station to another in the last 24 hours, in the shape of the floor snapshot's `flows`, and works out when each ticket reached its station. Agents read the count with the tool `tomradery_flows`, and the floor file includes it; the Floor layout does not draw it yet.

It reads status changes from Tomrade's history: at start for every ticket written to since the last one it knows, then after each write. They are kept in the table `plugin_tomradery_moves`, on this machine only: ids, times, versions and statuses, no titles or names. Rows older than 24 hours are pruned, except each ticket's last one, which says since when it waits.

- **Undone changes do not count**, and a change you redo counts again.
- **Epics, deleted tickets, and moves to or from Cancelled do not count.**
- **Changes synced from another machine** may show only after the ticket's next write here, or when the project is next opened.

## Floor file

Lets other windows, such as Factorio, draw the same floor. Settings → Tomradery floor file has one box per project, off by default, with the file's full path under it.

While a box is on, the plugin rewrites that file on change, at most once a second, and at least every 20 seconds. It replaces the file whole, so a reader never sees half of one. Turning the box off or unloading the plugin removes it. A project made while Tomrade runs gets its box after a restart.

The file holds ticket keys, worker ids, counts, states and times, never titles or names. `floorSnapshotSchema` in `packages/core` is its shape.

## Develop

Run these in `packages/plugin`, after `pnpm install` at the repository root:

```sh
pnpm run dev     # rebuilds on every change; load this folder in Tomrade → Settings → Plugins → Load folder
pnpm run test    # runs src/test.ts against a throwaway project, sandboxed
pnpm run check   # what someone installing it will see
pnpm run pack    # a .tomrade-plugin file anyone can install
```
