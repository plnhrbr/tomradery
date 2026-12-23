import { PER_PASS, queueOnBelt, STATIONS, type FloorItem, type FloorSnapshot, type FloorWorker } from "@tomradery/core";

export interface FloorOptions {
  /** A ticket's title. The snapshot carries none, so a window that may show them passes them here. */
  title?: (key: string) => string | undefined;
  /** Someone clicked a ticket, or pressed Enter or Space on it. */
  onOpen?: (key: string) => void;
}

// The floor's own units; the SVG scales them to the window.
const COLUMN = 200;
const TOP = 64;
const PASS = 20;
const PITCH = 16;
/** Within a column: the way down to the last pass, a pass's two ends, and the machine. */
const X = { down: 8, left: 34, right: 140, machine: 150 };
const MACHINE = 44;
/** A worker's own machine; they stand in pairs under the station's. */
const WORKER = 20;

const BLOCKED = "M0-6.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13ZM-4-1.5h8v3h-8Z";
const PERSON = "M0-6.5a3 3 0 1 0 0 6a3 3 0 1 0 0-6ZM-6 6.5a6 6 0 0 1 12 0Z";
/** The blocked sign with a person in place of its bar. */
const BLOCKED_PERSON = "M0-6.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13ZM0-4.8a2.1 2.1 0 1 0 0 4.2a2.1 2.1 0 1 0 0-4.2ZM-4 3.8a4 3.8 0 0 1 8 0Z";
const PLAIN = "M-5-5h10v10h-10Z";
/** What a worker's machine shows: running, paused, an alarm, or nothing once its session is gone. */
const WORKER_SIGN = {
  working: "M-3.5-5.5L5.5 0L-3.5 5.5Z",
  waiting: "M-4.5-5h3v10h-3ZM1.5-5h3v10h-3Z",
  stuck: "M-1.5-6.5h3v8h-3ZM-1.5 3.5h3v3h-3Z",
  gone: ""
};

const CSS = `
.floor { --line: var(--border-input, var(--meta)); position: relative; min-width: 900px; color: var(--fg); font-family: var(--font-body); }
.floor svg { display: block; width: 100%; }
.floor text { fill: var(--fg); font-size: 14px; text-anchor: end; }
.floor .count { font-size: 18px; text-anchor: middle; }
.floor .belt { fill: none; stroke-linejoin: round; stroke: var(--line); stroke-width: 18; }
.floor .belt + .belt { stroke: var(--surface-warm); stroke-width: 16; }
.floor .machine { fill: var(--surface); stroke: var(--line); stroke-width: 1.5; }
.floor .item { pointer-events: bounding-box; fill: var(--accent); }
.floor [role="button"] { cursor: pointer; }
.floor [data-key]:focus { outline: none; }
.floor [data-key]:focus-visible { outline: 2px solid var(--accent-active); outline-offset: 1px; }
.floor .person { fill: var(--warn); }
.floor .blocked { fill: var(--danger); fill-rule: evenodd; }
.floor .worker { pointer-events: bounding-box; color: var(--accent); }
.floor .worker rect { fill: currentColor; stroke: currentColor; stroke-width: 1.5; }
.floor .worker path { fill: var(--surface); }
.floor .worker.waiting { color: var(--warn); }
.floor .worker.stuck { color: var(--danger); }
.floor .worker.gone { color: var(--line); }
.floor .waiting rect, .floor .gone rect { fill: var(--surface); }
.floor .worker.waiting path { fill: currentColor; }
.floor .gone rect { stroke-dasharray: 3 2.5; }
.floor .tip { position: absolute; box-sizing: border-box; width: max-content; max-width: 280px; padding: 4px 8px;
  pointer-events: none; overflow-wrap: anywhere; font-size: 13px;
  background: var(--surface); border: 1px solid var(--line); border-radius: 4px; }
.floor .tip[hidden] { display: none; }
`;

function svg(tag: string, attributes: Record<string, string | number>, ...children: (Node | string)[]): SVGElement {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

const states = (item: FloorItem) => [item.blocked && "blocked", item.needsPerson && "waiting on a person"].filter(Boolean);

function mark({ blocked, needsPerson }: FloorItem): SVGElement {
  if (blocked) return svg("path", { d: needsPerson ? BLOCKED_PERSON : BLOCKED, class: "blocked" });
  return needsPerson ? svg("path", { d: PERSON, class: "person" }) : svg("path", { d: PLAIN });
}

/** What is known of a worker, in words. */
const about = ({ engine, state, item, since }: FloorWorker) => [
  engine,
  state,
  item ?? "no ticket",
  `since ${new Date(since).toLocaleString("en", { weekday: "short", hour: "numeric", minute: "2-digit" })}`
];

/** The belt from the station before, folded into as many passes as its queue needs. */
function beltPath(x: number, passes: number): string {
  let d = `M${x - COLUMN + X.machine + MACHINE + 1} ${TOP}`;
  if (passes > 1) d += `H${x + X.down}V${TOP + (passes - 1) * PASS}`;
  for (let pass = passes - 1; pass > 0; pass--) d += `H${x + (pass % 2 ? X.left : X.right)}V${TOP + (pass - 1) * PASS}`;
  return `${d}H${x + X.machine}`;
}

/**
 * Draws the floor into `root`, replacing what it drew there before. Call it again with each new snapshot:
 * tickets and workers that moved slide to their new place, and the focused one keeps the focus.
 */
export function drawFloor(root: HTMLElement, snapshot: FloorSnapshot, options: FloorOptions = {}): void {
  const before = new Map<string, string>();
  for (const el of root.querySelectorAll<SVGElement>(".floor [data-key]")) before.set(el.dataset.key!, el.style.transform);
  // A window in the background keeps its place too, but a layout's frame must not take the focus from the app around it.
  const active = document.activeElement as SVGElement | null;
  const focused = root.contains(active) && (window === window.top || document.hasFocus()) ? active!.dataset.key : undefined;

  /** A tip's heading and its line below, by the key of what it is about. */
  const tips = new Map<string, [string, string]>();
  let bottom = TOP + PASS;
  const stations = STATIONS.map(({ id }, column) => {
    const { label, count, blocked } = snapshot.stations.find((s) => s.id === id)!;
    const x = column * COLUMN;
    // The longest wait stands at the head of the queue.
    const queue = snapshot.items.filter((i) => i.station === id).sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
    const belt = queueOnBelt(queue.length);
    const workers = snapshot.workers.filter((w) => w.station === id);
    const row = (i: number) => TOP + MACHINE / 2 + 18 + Math.floor(i / 2) * (WORKER + 4);
    bottom = Math.max(bottom, TOP + belt.passes * PASS, workers.length && row(workers.length - 1) + WORKER / 2);
    const d = beltPath(x, belt.passes);
    // The desk counts nothing until the snapshot has one.
    const known = id !== "desk" || snapshot.desk !== null;
    const name = known ? `${label}: ${count} ${count === 1 ? "ticket" : "tickets"}${blocked ? `, ${blocked} blocked` : ""}` : label;
    const workerGroup = svg(
      "g",
      { role: "group", "aria-label": `Workers at ${label}` },
      ...workers.map((worker, i) => {
        // A ticket's key holds no space, so the two never meet.
        const key = `worker ${worker.id}`;
        const [engine, state, item, since] = about(worker);
        tips.set(key, [`${engine} · ${state}`, `${item} · ${since}`]);
        // The first stands on the right, as at a queue's head, so the arrow keys go the same way.
        const place = `translate(${x + X.machine + MACHINE - WORKER / 2 - (i % 2) * (WORKER + 4)}px, ${row(i)}px)`;
        return svg(
          "g",
          {
            class: `worker ${worker.state}`,
            role: "img",
            tabindex: i ? -1 : 0,
            "aria-label": about(worker).join(", "),
            "data-key": key,
            style: `transform: ${place}`
          },
          svg("rect", { x: -WORKER / 2, y: -WORKER / 2, width: WORKER, height: WORKER, rx: 3 }),
          svg("path", { d: WORKER_SIGN[worker.state] })
        );
      })
    );
    return svg(
      "g",
      { role: "group", "aria-label": name },
      svg("path", { d, class: "belt" }),
      svg("path", { d, class: "belt" }),
      svg("rect", { class: "machine", x: x + X.machine, y: TOP - MACHINE / 2, width: MACHINE, height: MACHINE, rx: 4 }),
      svg("text", { x: x + X.machine + MACHINE, y: TOP - MACHINE / 2 - 10, "aria-hidden": "true" }, label),
      svg("text", { class: "count", x: x + X.machine + MACHINE / 2, y: TOP + 6, "aria-hidden": "true" }, known ? String(count) : ""),
      ...queue.map((item, i) => {
        const { pass, back } = belt.slots[i];
        const title = options.title?.(item.key) ?? "";
        tips.set(item.key, [[item.key, ...states(item)].join(" · "), title]);
        const place = `translate(${x + X.left + 6 + (PER_PASS - 1 - back) * PITCH}px, ${TOP + pass * PASS}px)`;
        return svg(
          "g",
          {
            class: "item",
            role: options.onOpen ? "button" : "img",
            // Tab goes from station to station, the arrow keys along a queue.
            tabindex: i ? -1 : 0,
            "aria-label": [`${item.key} ${title}`.trim(), ...states(item)].join(", "),
            "data-key": item.key,
            style: `transform: ${place}`
          },
          mark(item)
        );
      }),
      ...(workers.length ? [workerGroup] : [])
    );
  });

  const picture = svg("svg", { viewBox: `0 0 ${STATIONS.length * COLUMN} ${bottom + 20}`, role: "group", "aria-label": "Floor" }, ...stations);
  const style = document.createElement("style");
  style.textContent = CSS;
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  const floor = document.createElement("div");
  floor.className = "floor";
  floor.append(style, picture, tip);

  const itemAt = (event: Event) => (event.target as Element).closest<SVGElement>(".item, .worker");
  const showTip = (el: SVGElement | null) => {
    tip.hidden = !el;
    if (!el) return;
    const [heading, line] = tips.get(el.dataset.key!)!;
    const strong = document.createElement("strong");
    strong.textContent = heading;
    const below = document.createElement("div");
    below.textContent = line;
    tip.replaceChildren(strong, below);
    const frame = floor.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const left = box.x + box.width / 2 - frame.x - tip.offsetWidth / 2;
    const above = box.y - frame.y - 4 - tip.offsetHeight;
    tip.style.left = `${Math.max(0, Math.min(left, frame.width - tip.offsetWidth))}px`;
    // Under a worker, so it does not cover the station the worker stands at.
    tip.style.top = `${above < 0 || el.matches(".worker") ? box.bottom - frame.y + 4 : above}px`;
  };
  // A click focuses too, but only the keyboard's focus keeps the tip up.
  const focusedItem = () => floor.querySelector<SVGElement>("[data-key]:focus-visible");
  floor.onpointerover = (event) => showTip(itemAt(event) ?? focusedItem());
  floor.onpointerleave = () => showTip(focusedItem());
  floor.addEventListener("focusin", () => showTip(focusedItem()));
  floor.addEventListener("focusout", () => showTip(null));
  const open = (el: SVGElement | null) => {
    if (el?.matches(".item")) options.onOpen?.(el.dataset.key!);
  };
  floor.onclick = (event) => open(itemAt(event));
  floor.onkeydown = (event) => {
    const el = itemAt(event);
    if (!el || event.metaKey || event.ctrlKey || event.altKey) return;
    const queue = [...el.parentElement!.querySelectorAll<SVGElement>(":scope > [data-key]")];
    const at = queue.indexOf(el);
    const go = { ArrowRight: at - 1, ArrowUp: at - 1, ArrowLeft: at + 1, ArrowDown: at + 1, Home: 0, End: queue.length - 1 }[event.key];
    if (go !== undefined) focusItem(queue[go]);
    else if (event.key === "Enter" || event.key === " ") open(el);
    else if (event.key === "Escape") showTip(null);
    else return;
    event.preventDefault();
  };

  root.replaceChildren(floor);
  if (focused) focusItem([...floor.querySelectorAll<SVGElement>("[data-key]")].find((el) => el.dataset.key === focused), true);
  if (!before.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const el of floor.querySelectorAll<SVGElement>("[data-key]")) {
    const from = before.get(el.dataset.key!);
    if (from && from !== el.style.transform) el.animate([{ transform: from }, { transform: el.style.transform }], { duration: 250, easing: "ease-out" });
  }
}

/** Focuses a ticket or a worker and makes it its group's tab stop. */
function focusItem(el: SVGElement | undefined, preventScroll = false): void {
  if (!el) return;
  el.parentElement!.querySelector(':scope > [tabindex="0"]')?.setAttribute("tabindex", "-1");
  el.setAttribute("tabindex", "0");
  el.focus({ preventScroll });
}
