/** How many items one pass of a belt holds. */
export const PER_PASS = 7;

/**
 * Where a queue of `count` items stands on the belt into its station, head first.
 * The belt runs straight while the queue fits one pass; a longer queue folds it into more passes, so a jam
 * takes up room. Pass 0 enters the station; `back` counts places from the station's side of the floor.
 * The number of passes is odd, so the belt always starts and ends running towards the station.
 */
export function queueOnBelt(count: number): { passes: number; slots: { pass: number; back: number }[] } {
  const full = Math.max(1, Math.ceil(count / PER_PASS));
  const slots = Array.from({ length: count }, (_, i) => {
    const pass = Math.floor(i / PER_PASS);
    const along = i % PER_PASS;
    return { pass, back: pass % 2 ? PER_PASS - 1 - along : along };
  });
  return { passes: full % 2 ? full : full + 1, slots };
}
