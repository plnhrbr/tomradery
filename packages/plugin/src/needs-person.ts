import type { Item } from "@tomradex/plugin-sdk";

/** The decision desk's rule: Verifying, or open with the label. RAD-22 makes it a function in core; use that then. */
export const needsPerson = ({ status, labels }: Pick<Item, "status" | "labels">) =>
  status === "verifying" || (status !== "done" && status !== "cancelled" && labels.includes("needs-person"));
