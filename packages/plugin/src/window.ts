import type { FloorSnapshot } from "@tomradery/core";
import { drawFloor } from "./draw-floor";

/** What the plugin sends its window: the floor, and the titles of the tickets on it. */
export interface WindowState {
  snapshot: FloorSnapshot;
  titles: Record<string, string>;
}

/** The part this page uses of the bridge Tomrade gives a plugin's window. */
declare const tomradeSurface: {
  onState(listener: (state: WindowState) => void): void;
  onLook(listener: (look: { dark: boolean; tokens: Record<string, string> }) => void): void;
};

tomradeSurface.onLook(({ dark, tokens }) => {
  const { style } = document.documentElement;
  style.colorScheme = dark ? "dark" : "light";
  for (const [name, value] of Object.entries(tokens)) style.setProperty(name, value);
});

tomradeSurface.onState(({ snapshot, titles }) => {
  drawFloor(document.getElementById("floor")!, snapshot, { title: (key) => titles[key] });
});
