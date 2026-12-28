import type { MigrationBuilder } from "node-pg-migrate";

// A device type whose write is an action in itself, not a state to hold
// (iot AGENTS_TO_DO.md 2026-12-28): `library.json` `writeIsAction` - a timed
// output's "on for N ms", a pulse. Such a value is never written again on its
// own (manualReassert.ts) - it would dose or open a valve a second time. NULL
// (not synced yet) counts as an action too. Synced from library.json like the rest.
export const up = (pgm: MigrationBuilder): void => {
  pgm.addColumn("library_items", { write_is_action: { type: "boolean" } });
};

export const down = (pgm: MigrationBuilder): void => {
  pgm.dropColumn("library_items", "write_is_action");
};
