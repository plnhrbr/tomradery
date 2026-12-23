import { buildFloor } from "@tomradery/core";
import type { LayoutModule, LayoutState } from "@tomradex/plugin-sdk";
import { drawFloor } from "./draw-floor";

type Item = LayoutState["items"][number];

// The decision desk's rule: Verifying, or open with the label. RAD-22 makes it a function in core; use that then.
const needsPerson = ({ status, labels }: Item) =>
  status === "verifying" || (status !== "done" && status !== "cancelled" && labels.includes("needs-person"));

/** The Floor layout. Tomrade mounts it in a sandboxed frame and hands it the view's tickets. */
export default {
  mount(root, api) {
    const draw = () => {
      const { items } = api.state;
      const byKey = new Map(items.map((i) => [i.key, i]));
      const snapshot = buildFloor({
        // An empty view has no key to read the prefix from, and the drawing does not show it.
        project: items[0]?.key.split("-")[0] ?? "none",
        // Only the view's tickets reach a layout, so a blocker the view filters out counts as closed.
        tickets: items.map((i) => ({ ...i, needsPerson: needsPerson(i) })),
        now: Date.now()
      });
      drawFloor(root, snapshot, {
        title: (key) => byKey.get(key)?.title,
        onOpen: (key) => void api.select(byKey.get(key)!.id)
      });
    };
    draw();
    const stop = api.onChange((_state, changed) => {
      if (changed.has("items")) draw();
    });
    // Done tickets leave Ship after 24 hours, whether or not a ticket changes.
    const clock = setInterval(draw, 60_000);
    return {
      unmount: () => {
        clearInterval(clock);
        stop();
        root.replaceChildren();
      }
    };
  }
} satisfies LayoutModule;
